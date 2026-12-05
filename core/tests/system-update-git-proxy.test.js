const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSystemUpdateService } = require('../dist/services/system-update');

const PROXY_CONFIG = ['-c', 'url.https://gh-proxy.com/https://github.com/.insteadOf=https://github.com/'];

function fixture(t, settings) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-git-proxy-'));
    t.after(() => {
        assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
        assert.ok(path.basename(root).startsWith('farm-git-proxy-'));
        fs.rmSync(root, { recursive: true, force: true });
    });
    const repoRoot = path.join(root, 'repo');
    const runtimeDir = path.join(root, 'runtime');
    fs.mkdirSync(path.join(repoRoot, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, 'tools'));
    fs.writeFileSync(path.join(repoRoot, 'tools/service-control.mjs'), '// fixture');
    fs.mkdirSync(runtimeDir);
    const settingsFile = path.join(runtimeDir, 'update-settings.json');
    if (settings !== undefined) fs.writeFileSync(settingsFile, JSON.stringify(settings));
    const calls = [];
    const state = { commit: 'a'.repeat(40), behind: 1, networkError: null };
    const execGit = async (_cwd, args) => {
        calls.push([...args]);
        const command = args[0] === '-c' ? args.slice(2) : args;
        if (command[0] === 'fetch' || command[0] === 'pull') {
            if (state.networkError) throw state.networkError;
            if (command[0] === 'pull') { state.commit = 'b'.repeat(40); state.behind = 0; }
            return '';
        }
        const results = {
            '--version': 'git version fixture',
            'rev-parse --abbrev-ref HEAD': 'main',
            'rev-parse HEAD': state.commit,
            'rev-parse --short HEAD': state.commit.slice(0, 7),
            'log -1 --format=%s HEAD': 'fixture commit',
            'rev-parse --abbrev-ref --symbolic-full-name @{u}': 'origin/main',
            'config --get branch.main.remote': 'origin',
            'status --porcelain --untracked-files=no': '',
            'rev-list --left-right --count HEAD...@{u}': `0\t${state.behind}`,
            'log --format=%H%x1f%h%x1f%s%x1f%an%x1f%ct -n 10 HEAD..@{u}': '',
        };
        const key = command.join(' ');
        assert.ok(Object.hasOwn(results, key), `Unexpected Git command: ${key}`);
        return results[key];
    };
    const options = { repoRoot, runtimeDir, releasesDir: path.join(root, 'releases'), isDocker: false, isPackaged: false, controlManaged: true, invocationId: '', execGit };
    return { calls, state, runtimeDir, settingsFile, service: createSystemUpdateService(options), reload: () => createSystemUpdateService(options) };
}

function networkCalls(calls) {
    return calls.filter(args => ['fetch', 'pull'].includes(args[0] === '-c' ? args[2] : args[0]));
}

test('Git acceleration defaults on and only prefixes network commands without writing Git configuration', async t => {
    const h = fixture(t);
    assert.equal((await h.service.getStatus()).gitProxyEnabled, true);
    await h.service.checkForUpdates();
    assert.deepEqual(networkCalls(h.calls), [[...PROXY_CONFIG, 'fetch', '--prune', 'origin']]);
    assert.ok(h.calls.filter(args => args[0] === '-c').every(args => args[2] === 'fetch'));
    assert.equal(fs.existsSync(h.settingsFile), false);
    assert.equal(h.calls.some(args => args[0] === 'config' && !args.includes('--get')), false);
});

test('disabling Git acceleration persists across service restarts and restores unmodified fetch and pull', async t => {
    const h = fixture(t);
    assert.deepEqual(await h.service.setGitProxyEnabled(false), { gitProxyEnabled: false });
    const service = h.reload();
    assert.equal((await service.getStatus()).gitProxyEnabled, false);
    await service.checkForUpdates();
    const result = await service.pullUpdates();
    assert.equal(result.pulled, true);
    assert.deepEqual(networkCalls(h.calls), [['fetch', '--prune', 'origin'], ['pull', '--ff-only', 'origin', 'main']]);
});

test('Git acceleration and backup toggles preserve each other and existing update preferences', async t => {
    const h = fixture(t, { keepBackups: false, gitProxyEnabled: false, futureSetting: 'preserved' });
    await h.service.setGitProxyEnabled(true);
    await h.service.setBackupEnabled(true);
    assert.deepEqual(JSON.parse(fs.readFileSync(h.settingsFile, 'utf8')), { keepBackups: true, gitProxyEnabled: true, futureSetting: 'preserved' });
    await h.service.setGitProxyEnabled(false);
    await h.service.setBackupEnabled(false);
    assert.deepEqual(JSON.parse(fs.readFileSync(h.settingsFile, 'utf8')), { keepBackups: false, gitProxyEnabled: false, futureSetting: 'preserved' });
    await h.service.setGitProxyEnabled(true);
    await h.service.checkForUpdates();
    assert.deepEqual(networkCalls(h.calls)[0], [...PROXY_CONFIG, 'fetch', '--prune', 'origin']);
});

test('Git acceleration rejects nonboolean values before changing settings or running Git', async t => {
    const h = fixture(t);
    for (const value of [undefined, null, 'false', 0, {}, []]) {
        await assert.rejects(h.service.setGitProxyEnabled(value), { statusCode: 400, code: 'INVALID_GIT_PROXY_SETTING' });
    }
    assert.equal(fs.existsSync(h.settingsFile), false);
    assert.equal(h.calls.length, 0);
});

test('damaged update settings block network requests and cannot be overwritten by either toggle', async t => {
    const h = fixture(t);
    fs.writeFileSync(h.settingsFile, '{damaged');
    await assert.rejects(h.service.checkForUpdates(), /读取 update-settings.json 失败/);
    await assert.rejects(h.service.setGitProxyEnabled(false), /读取 update-settings.json 失败/);
    await assert.rejects(h.service.setBackupEnabled(false), /读取 update-settings.json 失败/);
    assert.equal(fs.readFileSync(h.settingsFile, 'utf8'), '{damaged');
    assert.equal(networkCalls(h.calls).length, 0);
});

test('Git acceleration cannot change during a running deployment', async t => {
    const h = fixture(t, { gitProxyEnabled: true });
    fs.writeFileSync(path.join(h.runtimeDir, 'panel-update-job.json'), JSON.stringify({ id: 'fixture', pid: process.pid, status: 'running', startedAt: Date.now() }));
    await assert.rejects(h.service.setGitProxyEnabled(false), { statusCode: 409, code: 'UPDATE_BUSY' });
    assert.equal(JSON.parse(fs.readFileSync(h.settingsFile, 'utf8')).gitProxyEnabled, true);
});

test('network errors retain the selected acceleration setting and are not silently retried', async t => {
    const h = fixture(t);
    h.state.networkError = new Error('fixture proxy unavailable');
    await assert.rejects(h.service.checkForUpdates(), { code: 'GIT_FETCH_FAILED' });
    assert.equal(networkCalls(h.calls).length, 1);
    assert.equal((await h.service.getStatus()).gitProxyEnabled, true);
});

test('pull-and-apply uses the same acceleration for both checking and pulling', async t => {
    const h = fixture(t);
    await h.service.applyUpdate({ pullFirst: true });
    assert.deepEqual(networkCalls(h.calls), [[...PROXY_CONFIG, 'fetch', '--prune', 'origin'], [...PROXY_CONFIG, 'pull', '--ff-only', 'origin', 'main']]);
});

test('the Git acceleration route keeps authentication, admin authorization, strict validation and save confirmation', async t => {
    const h = fixture(t);
    const routes = new Map();
    const auth = () => {};
    const admin = () => {};
    const sandbox = { exports: {}, module: { exports: {} }, require: name => {
        if (name === '../../services/system-update') return { setSystemGitProxyEnabled: value => h.service.setGitProxyEnabled(value) };
        if (name === './middleware') return { createAuthRequired: () => auth, requireAdmin: admin, handleApiError: (_res, err) => { throw err; } };
        throw new Error(`Unexpected route dependency: ${name}`);
    } };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/controllers/admin/system-update-routes.js'), 'utf8'), sandbox);
    const app = Object.fromEntries(['get', 'post', 'put'].map(method => [method, (route, ...handlers) => routes.set(`${method} ${route}`, handlers)]));
    sandbox.module.exports.mountSystemUpdateRoutes(app, {});
    const handlers = routes.get('put /api/system/update/git-proxy-setting');
    assert.ok(handlers);
    assert.equal(handlers[0], auth);
    assert.equal(handlers[1], admin);
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await handlers[2]({ body: { gitProxyEnabled: 'false' } }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'INVALID_GIT_PROXY_SETTING');
    res.statusCode = 200;
    await handlers[2]({ body: { gitProxyEnabled: false } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.data.gitProxyEnabled, false);
});
