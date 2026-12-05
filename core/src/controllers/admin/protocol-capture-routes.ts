import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
let downloadRunning = false;
const { createAuthRequired, requireAdmin, getAccId } = require('./middleware');
const settingsStore = require('../../services/protocol-capture-settings');
const helperCapture = require('../../services/helper-protocol-capture');
const cocosManifest = require('../../services/cocos-resource-manifest');
const { mapExternalResources } = require('../../services/helper-resource-mappings');

function currentSessionDirectoryBytes(root: string): number {
    if (!fs.existsSync(root)) return 0;
    let total = 0;
    const stack = [root];
    while (stack.length) {
        const current = stack.pop();
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const target = path.join(current, entry.name);
            if (entry.isDirectory()) stack.push(target);
            else if (entry.isFile()) total += fs.statSync(target).size;
        }
    }
    return total;
}
function loadJson(file: string): any | null {
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return null;
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch { return null; }
}
function publicShareCandidate(candidate: any) {
    return {
        id: String(candidate.id || ''),
        timestamp: String(candidate.timestamp || ''),
        maskedShopGid: String(candidate.maskedShopGid || ''),
    };
}
function publicShopQuote(shop: any) {
    return {
        basePrice: String(shop?.basePrice ?? ''),
        bonusPrice: String(shop?.bonusPrice ?? ''),
        price: String(shop?.price ?? ''),
        priceKnown: shop?.priceKnown === true,
        remaining: String(shop?.remaining ?? ''),
        canSell: typeof shop?.canSell === 'boolean' ? shop.canSell : null,
    };
}
function publicSaleResult(sale: any) {
    return {
        count: String(sale?.count ?? ''),
        price: String(sale?.price ?? ''),
        total: String(sale?.total ?? ''),
        balance: String(sale?.balance ?? ''),
        quota: String(sale?.quota ?? ''),
    };
}
function safeProbeError(error: any, candidate?: any): string {
    let message = String(error?.message || '分享卡探测失败');
    if (candidate?.arkToken) message = message.split(String(candidate.arkToken)).join('[redacted]');
    if (candidate?.shopGid) message = message.split(String(candidate.shopGid)).join('[redacted]');
    return message.slice(0, 1000);
}

function mountProtocolCaptureRoutes(app: Application, ctx: AdminContext): void {
    const auth = createAuthRequired(ctx);
    app.get('/api/protocol-capture/helper-session/discover', auth, requireAdmin, (req: Request, res: Response) => {
        try {
            const saved = settingsStore.getSettings();
            const rawInput = String(req.query?.parent || saved.helperSessionDirectory || '').trim();
            if (!rawInput) return res.json({ ok: true, data: { parent: '', sessions: [] } });
            const resolved = path.resolve(rawInput);
            const candidates: string[] = [];
            const isSessionDir = (dir: string) => fs.existsSync(path.join(dir, 'session.json')) && fs.existsSync(path.join(dir, 'manifest.jsonl'));
            let parentDir = resolved;
            if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
                if (isSessionDir(resolved)) {
                    parentDir = path.dirname(resolved);
                }
            } else {
                parentDir = path.dirname(resolved);
            }
            if (fs.existsSync(parentDir) && fs.statSync(parentDir).isDirectory()) {
                for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
                    if (!entry.isDirectory()) continue;
                    const child = path.join(parentDir, entry.name);
                    if (isSessionDir(child)) candidates.push(child);
                }
            }
            const sessions = candidates.slice(0, 50).map(dir => {
                let startedAt = '';
                let frameCount = 0;
                try {
                    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8'));
                    if (Number(meta.started_at_ms)) startedAt = new Date(Number(meta.started_at_ms)).toISOString();
                } catch {}
                try {
                    frameCount = fs.readdirSync(dir).filter((n: string) => /^\d+-(?:send|recv)\.bin$/.test(n)).length;
                } catch {}
                return { id: path.basename(dir), directory: dir, startedAt, frameCount };
            }).sort((a, b) => b.id.localeCompare(a.id));
            res.json({ ok: true, data: { parent: parentDir, sessions } });
        } catch (error: any) {
            res.status(400).json({ ok: false, error: String(error?.message || '枚举会话目录失败').slice(0, 500) });
        }
    });
    app.post('/api/protocol-capture/helper-session/scan', auth, requireAdmin, async (req: Request, res: Response) => {
        try {
            const saved = settingsStore.getSettings();
            const directory = String(req.body?.directory || saved.helperSessionDirectory || '').trim();
            if (!directory) return res.status(400).json({ ok: false, error: '请填写 Helper 会话目录' });
            const result = await helperCapture.scanHelperSession(directory);
            const indexPath = settingsStore.helperIndexFile(directory);
            const helperAssetDirectory = settingsStore.helperAssetDirectory(directory);
            const bodyDirectory = settingsStore.helperRawBodyDirectory(directory);
            const pendingBodies: Array<{ target: string; bytes: Buffer }> = [];
            const persistedActivities = result.activities.map((activity: any) => {
                const bodyFile = `${activity.sequence}-${activity.bodySha256.slice(0, 12)}.bin`;
                const target = path.join(bodyDirectory, bodyFile);
                if (!fs.existsSync(target)) pendingBodies.push({ target, bytes: Buffer.from(activity.bodyBase64, 'base64') });
                const { bodyBase64: _bodyBase64, ...entry } = activity;
                return { ...entry, rawBodyFile: bodyFile };
            });
            const persisted = { ...result, activities: persistedActivities, resources: result.resources || [] };
            fs.mkdirSync(path.dirname(indexPath), { recursive: true });
            const tempPath = `${indexPath}.${process.pid}.tmp`;
            const indexText = JSON.stringify(persisted, null, 2);
            const storageEstimate = Buffer.byteLength(indexText) + pendingBodies.reduce((sum, item) => sum + item.bytes.length, 0);
            if (Buffer.byteLength(indexText) > 32 * 1024 * 1024) throw new Error('解码索引超过 32 MB 安全上限');
            const otherUsage = Math.max(0, currentSessionDirectoryBytes(settingsStore.helperStorageDirectory()) - currentSessionDirectoryBytes(settingsStore.helperStorageDirectory(directory)));
            if (otherUsage + storageEstimate > saved.maxBytes) throw new Error('Helper 会话原始 body 与索引超过当前磁盘预算，请调整预算后扫描');
            fs.mkdirSync(bodyDirectory, { recursive: true });
            for (const body of pendingBodies) fs.writeFileSync(body.target, body.bytes, { flag: 'wx', mode: 0o600 });
            fs.writeFileSync(tempPath, indexText, { mode: 0o600 });
            fs.renameSync(tempPath, indexPath);
            const resourceManifestPath = settingsStore.helperResourceManifestFile(directory);
            fs.mkdirSync(path.dirname(resourceManifestPath), { recursive: true });
            const resourceTempPath = `${resourceManifestPath}.${process.pid}.tmp`;
            const resourceManifestText = JSON.stringify({ sessionId: result.id, sessionDirectory: directory, resources: result.resources || [], unresolvedPaths: (result.activities || []).flatMap((activity: any) => (activity.resourcePaths || []).filter((resourcePath: string) => !(result.resources || []).some((item: any) => item.resourcePath === resourcePath))) }, null, 2);
            fs.writeFileSync(resourceTempPath, resourceManifestText, { mode: 0o600 });
            fs.renameSync(resourceTempPath, resourceManifestPath);
            const helperSettings = settingsStore.saveSettings({ ...saved, helperSessionDirectory: directory });
            const storage = settingsStore.pruneHelperStorage(directory);
            res.json({ ok: true, data: { ...persisted, sessionActivityBytes: Buffer.byteLength(indexText), helperAssetDirectory, storage, settings: helperSettings } });
        } catch (error: any) {
            res.status(400).json({ ok: false, error: String(error?.message || '读取 Helper 会话失败').slice(0, 1000) });
        }
    });
    app.post('/api/plugins/qq-miniapp-share-probe/probe', auth, requireAdmin, async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        const directory = String(settingsStore.getSettings().helperSessionDirectory || '').trim();
        if (!directory) return res.status(400).json({ ok: false, error: '请先在协议采集页配置 Helper 会话目录' });

        let activeCandidate: any;
        try {
            const candidates = await helperCapture.extractYshfFriendShopCandidates(directory);
            const candidateId = String(req.body?.candidateId || '').trim();
            if (candidateId) {
                activeCandidate = candidates.find((item: any) => item.id === candidateId);
                if (!activeCandidate) return res.status(409).json({ ok: false, error: '候选已变化或分享凭据已过期，请重新扫描' });
                const shop = await ctx.provider.getSweetPotatoShop(accountId, activeCandidate.shopGid, activeCandidate.arkToken);
                return res.json({ ok: true, data: { status: 'queried', candidate: publicShareCandidate(activeCandidate), shop: publicShopQuote(shop) } });
            }
            if (!candidates.length) return res.json({ ok: true, data: { status: 'not-found', candidates: [] } });
            if (candidates.length > 1) {
                return res.json({ ok: true, data: { status: 'choose-candidate', candidates: candidates.map(publicShareCandidate) } });
            }
            activeCandidate = candidates[0];
            const shop = await ctx.provider.getSweetPotatoShop(accountId, activeCandidate.shopGid, activeCandidate.arkToken);
            return res.json({ ok: true, data: { status: 'queried', candidate: publicShareCandidate(activeCandidate), shop: publicShopQuote(shop) } });
        } catch (error: any) {
            return res.status(400).json({ ok: false, error: safeProbeError(error, activeCandidate) });
        }
    });
    app.post('/api/plugins/qq-miniapp-share-probe/sell', auth, requireAdmin, async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        const candidateId = String(req.body?.candidateId || '').trim();
        const count = String(req.body?.count ?? '').trim();
        if (!/^[a-f0-9]{24}$/.test(candidateId)) return res.status(400).json({ ok: false, error: '请重新扫描好友分享卡' });
        if (!/^[1-9]\d{0,18}$/.test(count) || BigInt(count) > 9223372036854775807n) {
            return res.status(400).json({ ok: false, error: '出售数量必须是有效的正整数' });
        }
        const directory = String(settingsStore.getSettings().helperSessionDirectory || '').trim();
        if (!directory) return res.status(400).json({ ok: false, error: '请先在协议采集页配置 Helper 会话目录' });

        let candidate: any;
        try {
            const candidates = await helperCapture.extractYshfFriendShopCandidates(directory);
            candidate = candidates.find((item: any) => item.id === candidateId);
            if (!candidate) return res.status(409).json({ ok: false, error: '候选已变化或分享凭据已过期，请重新扫描' });
            const sale = await ctx.provider.sellSweetPotato(accountId, candidate.shopGid, count, candidate.arkToken);
            return res.json({ ok: true, data: { candidate: publicShareCandidate(candidate), sale: publicSaleResult(sale) } });
        } catch (error: any) {
            return res.status(400).json({ ok: false, error: safeProbeError(error, candidate) });
        }
    });
    app.get('/api/protocol-capture', auth, requireAdmin, async (_req: Request, res: Response) => {
        try {
            const settings = settingsStore.getSettings();
            const hasSessionDirectory = Boolean(String(settings.helperSessionDirectory || '').trim());
            let helperIndex = hasSessionDirectory ? loadJson(settingsStore.helperIndexFile(settings.helperSessionDirectory)) : null;
            if (helperIndex && path.resolve(helperIndex.directory) !== path.resolve(settings.helperSessionDirectory)) helperIndex = null;
            let totalBytes = 0;
            const helperAssetDirectory = hasSessionDirectory ? settingsStore.helperAssetDirectory(settings.helperSessionDirectory) : '';
            const assetsManifest = helperAssetDirectory ? loadJson(path.join(helperAssetDirectory, 'manifest.json')) : null;
            if (helperAssetDirectory && fs.existsSync(helperAssetDirectory)) {
                const stack = [helperAssetDirectory];
                while (stack.length) {
                    const current = stack.pop();
                    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
                        const target = path.join(current, entry.name);
                        if (entry.isDirectory()) stack.push(target);
                        else if (entry.isFile()) totalBytes += fs.statSync(target).size;
                    }
                }
            }
            const bodyDirectory = hasSessionDirectory ? settingsStore.helperRawBodyDirectory(settings.helperSessionDirectory) : '';
            if (bodyDirectory) totalBytes += currentSessionDirectoryBytes(bodyDirectory);
            const activities = (helperIndex?.activities || []).map((activity: any) => ({
                ...activity,
                rawBodyPath: activity.rawBodyFile && bodyDirectory ? path.join(bodyDirectory, activity.rawBodyFile) : '',
            }));
            const sessions = helperIndex ? [{
                date: helperIndex.startedAt || '', startedAt: helperIndex.startedAt || '', formatVersion: helperIndex.formatVersion || 0,
                indexSchemaVersion: Number(helperIndex.indexSchemaVersion) || 1,
                id: helperIndex.id, directory: helperIndex.directory || settings.helperSessionDirectory,
                bytes: helperIndex.bytes || 0, frameCount: helperIndex.frameCount || 0,
                activityCount: helperIndex.activityCount || 0, frameErrors: helperIndex.frameErrors || 0,
                trafficStats: helperIndex.trafficStats || null,
                frameStats: helperIndex.frameStats || null,
                decoderMeta: helperIndex.decoderMeta || null,
                connections: helperIndex.connections || [],
                activities,
                frames: helperIndex.frames || [],
                rpcPairs: helperIndex.rpcPairs || [],
                notifications: helperIndex.notifications || [],
                methodSummary: helperIndex.methodSummary || [],
            }] : [];
            const resourceIndex = hasSessionDirectory ? loadJson(settingsStore.helperResourceManifestFile(settings.helperSessionDirectory)) : null;
            const resources = resourceIndex?.resources || assetsManifest?.resources || helperIndex?.resources || [];
            const manifestSettings = cocosManifest.runtimeSettings();
            const extractedResources = [...mapExternalResources(helperIndex || { activities: [] }), ...(resourceIndex?.resources || [])];
            const storage = hasSessionDirectory ? settingsStore.pruneHelperStorage(settings.helperSessionDirectory) : { usedBytes: 0, maxBytes: settings.maxBytes, currentDirectory: '' };
            res.json({ ok: true, data: {
                settings, manifestSettings, storage, source: 'qq-farm-code-helper', directory: settings.helperSessionDirectory,
                helperSessionDirectory: settings.helperSessionDirectory,
                helperAssetDirectory, rawBodyDirectory: bodyDirectory,
                indexedAt: helperIndex?.startedAt || '', sessions, totalBytes, assets: [...extractedResources, ...resources].slice(-500).reverse(),
            } });
        } catch (error: any) { res.status(500).json({ ok: false, error: error.message || '读取 Helper 会话索引失败' }); }
    });
    app.get('/api/protocol-capture/helper-session/frame', auth, requireAdmin, async (req: Request, res: Response) => {
        try {
            const saved = settingsStore.getSettings();
            const directory = String(req.query?.directory || saved.helperSessionDirectory || '').trim();
            const target = String(req.query?.file || req.query?.sequence || '').trim();
            if (!directory) return res.status(400).json({ ok: false, error: '请先指定 Helper 会话目录' });
            if (!target) return res.status(400).json({ ok: false, error: '请指定帧文件名或序号' });
            const detail = await helperCapture.inspectSingleFrame(directory, target);
            res.json({ ok: true, data: detail });
        } catch (error: any) {
            res.status(400).json({ ok: false, error: String(error?.message || '读取单帧详情失败').slice(0, 1000) });
        }
    });
    app.post('/api/protocol-capture/resource-manifest', auth, requireAdmin, async (req: Request, res: Response) => {
        try {
            const previous = settingsStore.getSettings();
            const settings = settingsStore.saveSettings({ ...previous, ...req.body });
            const response = await cocosManifest.loadManifestSettings();
            if (response.configured) {
                const index = loadJson(settingsStore.helperResourceManifestFile(settings.helperSessionDirectory));
                const paths = [...new Set([
                    ...(index?.resources || []).map((item: any) => String(item.resourcePath || '')),
                    ...(index?.activities || []).flatMap((activity: any) => activity.resourcePaths || []),
                ].filter(Boolean))];
                const pathOwners = new Map<string, string>();
                for (const activity of index?.activities || []) for (const resourcePath of activity.resourcePaths || []) {
                    const activityId = (activity.activityIds || []).find((id: string) => /^202\d{7}$/.test(String(id))) || (activity.activityIds || [])[0] || 'unknown';
                    if (resourcePath && !pathOwners.has(resourcePath)) pathOwners.set(resourcePath, activityId);
                }
                const mapped = paths.map((resourcePath: string) => ({ ...response.resolvePath(resourcePath, 'cocos-manifest-path'), activityId: pathOwners.get(resourcePath) || 'unknown' }));
                response.requestedPaths = mapped;
                response.unresolvedPaths = mapped.filter((item: any) => !item.resourceUrl);
                response.resolvedResources = mapped.filter((item: any) => item.resourceUrl);
            }
            const manifestPath = settingsStore.helperResourceManifestFile(settings.helperSessionDirectory);
            const current = loadJson(manifestPath) || { sessionId: path.basename(settings.helperSessionDirectory), sessionDirectory: settings.helperSessionDirectory, resources: [] };
            const updates = response.resolvedResources || [];
            if (updates.length) {
                const byKey = new Map((current.resources || []).map((item: any) => [`${item.resourcePath}|${item.resourceUrl}`, item]));
                const activityIdsByPath = new Map<string, string>();
                for (const row of current.resources || []) if (row.resourcePath && row.activityId) activityIdsByPath.set(row.resourcePath, row.activityId);
                updates.forEach((item: any) => byKey.set(`${item.resourcePath}|${item.resourceUrl}`, { ...item, activityId: activityIdsByPath.get(item.resourcePath) || 'unknown', version: settings.resourceBundleVersion }));
                current.resources = [...byKey.values()];
                current.manifest = { url: response.manifestUrl, sha256: response.manifestSha256 };
                fs.writeFileSync(manifestPath, JSON.stringify(current, null, 2), { mode: 0o600 });
            }
            res.json({ ok: true, data: { ...response, settings, resourceCount: current.resources?.length || 0, saved: updates.length > 0 } });
        } catch (error: any) { res.status(400).json({ ok: false, error: String(error?.message || 'Cocos manifest 解析失败').slice(0, 1000) }); }
    });
    app.post('/api/protocol-capture/download-assets', auth, requireAdmin, async (_req: Request, res: Response) => {
        if (downloadRunning) return res.status(409).json({ ok: false, error: '素材下载任务正在运行' });
        downloadRunning = true;
        try {
            const saved = settingsStore.getSettings();
            const indexPath = settingsStore.helperIndexFile(saved.helperSessionDirectory);
            if (!fs.existsSync(indexPath)) throw new Error('请先扫描 Helper 会话，建立活动资源索引');
            const indexDoc = loadJson(indexPath);
            if (!indexDoc || path.resolve(indexDoc.directory) !== path.resolve(saved.helperSessionDirectory)) throw new Error('索引和当前 Helper 会话目录不匹配，请重新扫描');
            const resourceManifestPath = settingsStore.helperResourceManifestFile(saved.helperSessionDirectory);
            if (!fs.existsSync(resourceManifestPath)) throw new Error('请先扫描 Helper 会话，生成活动资源路径清单');
            const outputDir = settingsStore.helperAssetDirectory(saved.helperSessionDirectory);
            const scriptCandidates = [
                path.resolve(__dirname, '../../../tools/download-captured-activity-assets.js'),
                path.resolve(__dirname, '../../../../tools/download-captured-activity-assets.js'),
            ];
            const script = scriptCandidates.find((candidate: string) => fs.existsSync(candidate));
            if (!script) throw new Error('找不到活动素材下载脚本，请更新本地构建');
            const { stdout } = await execFileAsync(process.execPath, [script, '', `--index-file=${resourceManifestPath}`, `--out-dir=${outputDir}`], { timeout: 120000, maxBuffer: 256 * 1024 });
            res.json({ ok: true, data: { output: String(stdout || '').trim() } });
        } catch (error: any) { res.status(500).json({ ok: false, error: String(error?.stderr || error?.message || '素材下载失败').slice(0, 2000) }); }
        finally { downloadRunning = false; }
    });
    app.put('/api/protocol-capture/settings', auth, requireAdmin, (req: Request, res: Response) => {
        try {
            const current = settingsStore.getSettings();
            const data = settingsStore.saveSettings({ ...current, ...req.body });
            res.json({ ok: true, data: { settings: data, directory: data.helperSessionDirectory, helperAssetDirectory: settingsStore.helperAssetDirectory(data.helperSessionDirectory) } });
        } catch (error: any) { res.status(400).json({ ok: false, error: error.message || '保存采集设置失败' }); }
    });
}
module.exports = { mountProtocolCaptureRoutes };
