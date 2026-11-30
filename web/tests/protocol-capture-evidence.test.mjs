import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function loadEvidenceHelpers() {
  const source = readFileSync(new URL('../src/utils/protocol-capture-evidence.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(require, mod, mod.exports)
  return mod.exports
}

test('filterRpcPairs filters noise, yshf, unpaired status, and keyword without inferring adjacency', () => {
  const { filterRpcPairs } = loadEvidenceHelpers()
  const pairs = [
    {
      id: '1:116',
      connectionId: 1,
      clientSeq: '116',
      status: 'paired',
      service: 'gamepb.visitpb.VisitService',
      method: 'Enter',
      rpcKey: 'gamepb.visitpb.VisitService.Enter',
      cmd: null,
      cmdLabel: '',
      activityId: '',
      errorCode: '0',
      errorMessage: '',
      latencyMs: 12,
      interleavedCount: 0,
      isNoise: false,
      isYshf: false,
      requestSummary: 'host_gid=[redacted] reason=5',
      responseSummary: 'lands=24',
      request: { sequence: 241, file: '000241-send.bin' },
      response: { sequence: 242, file: '000242-recv.bin' },
      nearbyNotifications: [],
      sortOrder: 241,
    },
    {
      id: '1:121',
      connectionId: 1,
      clientSeq: '121',
      status: 'paired',
      service: 'gamepb.activitypb.ActivityService',
      method: 'Operate',
      rpcKey: 'gamepb.activitypb.ActivityService.Operate',
      cmd: 93,
      cmdLabel: '出售蜜薯',
      activityId: '2026111708',
      errorCode: '0',
      errorMessage: '',
      latencyMs: 15,
      interleavedCount: 0,
      isNoise: false,
      isYshf: true,
      requestSummary: 'cmd 93 出售 count=660',
      responseSummary: '卖出 660 单价=241',
      request: { sequence: 251, file: '000251-send.bin' },
      response: { sequence: 252, file: '000252-recv.bin' },
      nearbyNotifications: [],
      sortOrder: 251,
    },
    {
      id: '1:122',
      connectionId: 1,
      clientSeq: '122',
      status: 'paired',
      service: 'gamepb.userpb.UserService',
      method: 'Heartbeat',
      rpcKey: 'gamepb.userpb.UserService.Heartbeat',
      cmd: null,
      cmdLabel: '',
      activityId: '',
      errorCode: '0',
      errorMessage: '',
      latencyMs: 5,
      interleavedCount: 0,
      isNoise: true,
      isYshf: false,
      requestSummary: '',
      responseSummary: '',
      request: { sequence: 254, file: '000254-send.bin' },
      response: { sequence: 255, file: '000255-recv.bin' },
      nearbyNotifications: [],
      sortOrder: 254,
    },
    {
      id: '1:260',
      connectionId: 1,
      clientSeq: '260',
      status: 'ambiguous',
      service: 'gamepb.sharepb.ShareService',
      method: 'ReportShare',
      rpcKey: 'gamepb.sharepb.ShareService.ReportShare',
      cmd: null,
      cmdLabel: '',
      activityId: '',
      errorCode: '0',
      errorMessage: '',
      latencyMs: null,
      interleavedCount: 6,
      isNoise: false,
      isYshf: false,
      requestSummary: 'field_1=28',
      responseSummary: '',
      request: { sequence: 536, file: '000536-send.bin' },
      response: null,
      nearbyNotifications: [],
      sortOrder: 536,
    },
  ]

  assert.equal(filterRpcPairs(pairs, { keyword: '', hideNoise: true, yshfOnly: false, status: 'all' }).length, 3)
  assert.equal(filterRpcPairs(pairs, { keyword: '', hideNoise: false, yshfOnly: true, status: 'all' }).length, 1)
  assert.equal(filterRpcPairs(pairs, { keyword: 'cmd 93', hideNoise: true, yshfOnly: false, status: 'all' })[0].clientSeq, '121')
  assert.equal(filterRpcPairs(pairs, { keyword: '', hideNoise: true, yshfOnly: false, status: 'unpaired' })[0].clientSeq, '260')
})

test('buildEvidenceMarkdown outputs client_seq paired rows and separate notifications in frame order', () => {
  const { buildEvidenceMarkdown } = loadEvidenceHelpers()
  const md = buildEvidenceMarkdown(
    'session-1795706845015',
    [
      {
        id: '1:251',
        connectionId: 1,
        clientSeq: '251',
        status: 'paired',
        service: 'gamepb.activitypb.ActivityService',
        method: 'Operate',
        rpcKey: 'gamepb.activitypb.ActivityService.Operate',
        cmd: 91,
        cmdLabel: '每日领种',
        activityId: '2026111708',
        errorCode: '0',
        errorMessage: '',
        latencyMs: 21,
        interleavedCount: 0,
        isNoise: false,
        isYshf: true,
        requestSummary: 'cmd 91 每日领种',
        responseSummary: '领种 item=20307 ×28',
        request: { sequence: 522, file: '000522-send.bin', decodeStatus: 'decoded-tsdk-protobuf' },
        response: { sequence: 523, file: '000523-recv.bin', decodeStatus: 'decoded-protobuf' },
        nearbyNotifications: [],
        sortOrder: 522,
      },
    ],
    [
      {
        sequence: 524,
        connectionId: 1,
        timestamp: '2026-11-26T16:02:48.026Z',
        timestampMs: 1795708968026,
        file: '000524-recv.bin',
        eventName: 'gamepb.itempb.ItemNotify',
        protobufType: 'gamepb.itempb.ItemNotify',
        decodeStatus: 'decoded-protobuf',
        summary: 'item=20307 delta=28 count=28',
        bodyBytes: 67,
        bodySha256: 'abc',
        decoded: null,
        bodyWire: [],
        unknownFields: [],
        reencodedIdentical: true,
      },
    ],
  )
  assert.match(md, /000522 → 000523 \| 251 \| 已配对 \| ActivityService\.Operate cmd 91 \(每日领种\)/)
  assert.match(md, /000524，通知 \| — \| 服务端推送 \| itempb\.ItemNotify \| 0 \| item=20307 delta=28 count=28/)
})
