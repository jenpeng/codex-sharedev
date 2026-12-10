#!/usr/bin/env node
/**
 * Mock 参数封装器（sharedev-mock-data 技能配套脚本）
 *
 * 解决一个硬限制：sharedev apl debug --params 只能走命令行参数，
 * 而 macOS 的 ARG_MAX = 1048576 字节（还要与全部环境变量共享额度）。
 * 实测：base64 参数 699104 字符可通过，1365388 字符直接
 *       `zsh: argument list too long: sharedev`（exit 127，且没有任何 CLI 输出）。
 * 所以「一条大参数装不下」不是平台限制，是 OS 限制 —— 必须分片调用同一个函数。
 *
 * 子命令：
 *   plan       按条数+字节双约束切分创建配置，产出 parts/*.b64 与 mock_data 记录文件，并打印执行命令
 *   record     把某一批 debug 的 Run Result 合并回记录文件
 *   clean-plan 从记录文件收集幂等键，按 ≤20 切分成清理参数并打印清理命令
 *   status     汇总记录文件里各批次完成情况和未清理数据
 *
 * 用法：
 *   node mock_envelope.js plan --config rows.json --label crm-accounts --out <enterpriseEA>/deliverables/mock_data
 *   node mock_envelope.js record --manifest <记录文件> --batch 1 --result result.json
 *   node mock_envelope.js clean-plan --manifest <记录文件>
 *   node mock_envelope.js status --manifest <记录文件>
 *
 * rows.json 结构：
 * {
 *   "objectApiName": "AccountObj",
 *   "idempotentKeyField": "name",
 *   "parentLookup": { "objectApiName":"AccountObj", "idField":"account_id", "nameField":"name", "fromField":"accountName" },
 *   "rows": [ {字段:值}, ... ]
 * }
 */
const fs = require('fs');
const path = require('path');

const CHUNK_ROWS = 20;        // 单次条数：既满足幂等预查 limit 100 的余量，也满足清理端 ≤20，且实测 20 条 batchCreate 7.7s 能在 CLI 轮询窗口内返回
const MAX_B64_BYTES = 196608; // 单次 base64 参数上限 192KB：远低于实测安全线（699K 字符可用），给环境变量留出额度
const GEN_FN = 'MockDataGenerator__c';
const CLEAN_FN = 'MockDataCleaner__c';

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i === -1 ? null : (process.argv[i + 1] || null);
}
function ts() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function b64(obj) {
  return 'b64:' + Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

const mode = process.argv[2];
if (!mode || !['plan', 'record', 'clean-plan', 'status'].includes(mode)) {
  console.error('用法: node mock_envelope.js <plan|record|clean-plan|status> [选项]');
  process.exit(2);
}

if (mode === 'plan') {
  const cfgPath = arg('config');
  const label = arg('label') || 'mock';
  const outDir = arg('out');
  const chunkRows = parseInt(arg('chunk-rows') || String(CHUNK_ROWS), 10);
  const maxBytes = parseInt(arg('max-bytes') || String(MAX_B64_BYTES), 10);
  if (!cfgPath || !outDir) { console.error('plan 需要 --config 与 --out'); process.exit(2); }

  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const need = ['objectApiName', 'idempotentKeyField', 'rows'];
  const miss = need.filter(k => !cfg[k]);
  if (miss.length) { console.error('配置缺少字段: ' + miss.join(',')); process.exit(2); }
  if (!Array.isArray(cfg.rows) || cfg.rows.length === 0) { console.error('rows 必须是非空数组'); process.exit(2); }

  const keyField = cfg.idempotentKeyField;
  const chunks = [];
  let cur = { rows: [], bytes: 0 };
  for (const row of cfg.rows) {
    const rowBytes = Buffer.byteLength(JSON.stringify(row), 'utf8');
    // 单行就超预算 → 该行必须瘦身（拆字段或去掉超长文本），否则永远发不出去
    if (rowBytes * 1.34 + 200 > maxBytes) {
      console.error(`❌ 单行编码后约 ${Math.round(rowBytes * 1.34)} 字节，超过单次预算 ${maxBytes}：${JSON.stringify(row[keyField])}`);
      console.error('   处置：缩短该行的长文本字段（备注/地址），或改由函数内置数据；不要指望调大预算突破 ARG_MAX');
      process.exit(1);
    }
    if (cur.rows.length >= chunkRows || cur.bytes + rowBytes > maxBytes * 0.7) {
      if (cur.rows.length) chunks.push(cur);
      cur = { rows: [], bytes: 0 };
    }
    cur.rows.push(row);
    cur.bytes += rowBytes;
  }
  if (cur.rows.length) chunks.push(cur);

  const stamp = ts();
  const dirName = `${stamp}-${label}`;
  const baseDir = path.resolve(outDir);
  const partsDir = path.join(baseDir, dirName + '.parts');
  fs.mkdirSync(partsDir, { recursive: true });

  const manifest = {
    kind: 'mock-data-manifest',
    version: 1,
    label,
    createdAt: new Date().toISOString(),
    objectApiName: cfg.objectApiName,
    idempotentKeyField: keyField,
    parentLookup: cfg.parentLookup || null,
    functions: { generate: GEN_FN, clean: CLEAN_FN },
    totals: { rows: cfg.rows.length, chunks: chunks.length, cleaned: 0 },
    chunkPolicy: { chunkRows, maxBase64Bytes: maxBytes, argMaxBytes: 1048576 },
    batches: []
  };

  chunks.forEach((c, i) => {
    const sub = { objectApiName: cfg.objectApiName, idempotentKeyField: keyField, batchIndex: i + 1, batchTotal: chunks.length, rows: c.rows };
    if (cfg.parentLookup) sub.parentLookup = cfg.parentLookup;
    const encoded = b64(sub);
    const partFile = path.join(partsDir, `batch-${String(i + 1).padStart(2, '0')}.b64`);
    fs.writeFileSync(partFile, encoded);
    manifest.batches.push({
      index: i + 1,
      keys: c.rows.map(r => r[keyField]),
      rowCount: c.rows.length,
      paramBytes: Buffer.byteLength(encoded, 'utf8'),
      partFile,
      result: null
    });
  });

  const manifestPath = path.join(baseDir, `${dirName}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  console.log(`记录文件: ${manifestPath}`);
  console.log(`分片: ${chunks.length} 批 / 共 ${cfg.rows.length} 行，单批最大参数 ${Math.max(...manifest.batches.map(b => b.paramBytes))} 字节（预算 ${maxBytes}，OS ARG_MAX 1048576）`);
  console.log('\n执行命令（在 <enterpriseEA> 目录下逐条跑）:');
  console.log('# 🔴 每批只 debug 一次：用 tee 落盘后，既看输出又回写 record。');
  console.log('#    重复跑 debug 会把「新建」变成「已存在」，记录里的 created 就失真了。');
  const self = path.resolve(__filename);
  manifest.batches.forEach(b => {
    const out = `${b.partFile}.result.json`;
    console.log(`  sharedev apl debug ${GEN_FN} --params "mockConfig=$(cat '${b.partFile}')" | tee '${out}'   # 批 ${b.index} ${b.rowCount} 行`);
    console.log(`  node '${self}' record --manifest '${manifestPath}' --batch ${b.index} --result '${out}'`);
  });
}

if (mode === 'record') {
  const manifestPath = arg('manifest');
  const batchIdx = parseInt(arg('batch'), 10);
  if (!manifestPath || !batchIdx) { console.error('record 需要 --manifest 与 --batch'); process.exit(2); }
  let raw = arg('result') ? fs.readFileSync(path.resolve(arg('result')), 'utf8') : fs.readFileSync(0, 'utf8');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) { console.error('❌ 输入里没有 JSON 结果'); process.exit(2); }
  const result = JSON.parse(raw.slice(start, end + 1));

  const m = JSON.parse(fs.readFileSync(path.resolve(manifestPath), 'utf8'));
  const b = m.batches.find(x => x.index === batchIdx);
  if (!b) { console.error('❌ 记录里没有批 ' + batchIdx); process.exit(2); }
  b.result = {
    success: !!result.success,
    created: result.created || 0,
    skipped: result.skipped || 0,
    createdIds: result.createdIds || [],
    message: result.message || '',
    recordedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.resolve(manifestPath), JSON.stringify(m, null, 2));
  console.log(`批 ${batchIdx} 已回写：success=${b.result.success} created=${b.result.created} skipped=${b.result.skipped}`);
  const done = m.batches.filter(x => x.result).length;
  console.log(`进度 ${done}/${m.batches.length} 批`);
}

if (mode === 'clean-plan') {
  const manifestPath = path.resolve(arg('manifest') || '');
  if (!manifestPath) { console.error('clean-plan 需要 --manifest'); process.exit(2); }
  const purgeArg = arg('purge');
  const purge = purgeArg === null ? true : purgeArg !== 'false';
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const keys = [];
  // 用计划里的名单（plan 时就确定），不依赖运行结果：结果只用于人工核对
  m.batches.forEach(b => (b.keys || []).forEach(k => { if (k && !keys.includes(k)) keys.push(k); }));
  if (!keys.length) { console.log('记录里没有键名单，无需清理'); process.exit(0); }

  const partsDir = manifestPath.replace(/\.json$/, '.clean.parts');
  fs.mkdirSync(partsDir, { recursive: true });
  const cleanChunks = [];
  for (let i = 0; i < keys.length; i += CHUNK_ROWS) cleanChunks.push(keys.slice(i, i + CHUNK_ROWS));

  console.log(`清理计划: ${m.objectApiName} 按 ${m.idempotentKeyField} 共 ${keys.length} 个键，切 ${cleanChunks.length} 批（单批 ≤${CHUNK_ROWS}，同时满足 batchRemove≤30 与 bulkDelete≤20）`);
  console.log(purge ? '模式: 作废 + 彻底删除（不可恢复）' : '模式: 仅作废（回收站可恢复）');
  cleanChunks.forEach((ck, i) => {
    const cfg = { objectApiName: m.objectApiName, idempotentKeyField: m.idempotentKeyField, keys: ck, purge };
    const encoded = b64(cfg);
    const partFile = path.join(partsDir, `clean-${String(i + 1).padStart(2, '0')}.b64`);
    fs.writeFileSync(partFile, encoded);
    cleanChunks[i] = { keys: ck, partFile, paramBytes: Buffer.byteLength(encoded, 'utf8') };
  });
  console.log('\n执行命令（先子后父：多个记录文件时按 联系人 → 商机 → 客户 顺序清理）:');
  cleanChunks.forEach((c, i) => {
    console.log(`  sharedev apl debug ${CLEAN_FN} --params "mockConfig=$(cat '${c.partFile}')"  # 清批 ${i + 1} ${c.keys.length} 条 / ${c.paramBytes} 字节`);
  });
  console.log(`\n提示：每批返回体里 remain 必须为 0，否则该批未删净`);
}

if (mode === 'status') {
  const manifestPath = path.resolve(arg('manifest') || '');
  if (!manifestPath) { console.error('status 需要 --manifest'); process.exit(2); }
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const done = m.batches.filter(b => b.result);
  const ok = done.filter(b => b.result.success);
  const created = done.reduce((s, b) => s + (b.result.created || 0), 0);
  const skipped = done.reduce((s, b) => s + (b.result.skipped || 0), 0);
  console.log(`${m.label} | ${m.objectApiName} | 批次 ${done.length}/${m.batches.length} 已回写，其中成功 ${ok.length}`);
  console.log(`累计 created=${created} skipped=${skipped} 计划行数=${m.totals.rows}`);
  const failed = done.filter(b => !b.result.success);
  if (failed.length) failed.forEach(b => console.log(`  ❌ 批 ${b.index}: ${b.result.message}`));
}
