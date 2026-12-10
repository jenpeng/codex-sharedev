#!/usr/bin/env node
/**
 * 清理名单提取器（sharedev-mock-data 技能配套脚本）
 *
 * 作用：从样例数据函数的 sampleRows 池里把「幂等键名单」抽出来，产出三样东西：
 *   1) 每个对象的 dry-run 查询 filter JSON（可直接喂 sharedev data record query-by-fields）
 *   2) 可直接粘进清理函数 Groovy 的 List<String> 字面量
 *   3) 名单汇总 JSON（供人工核对条数是否与当初写入量一致）
 *
 * 用法：
 *   node extract_sample_names.js --spec <spec.json> --out <输出目录>
 *
 * spec.json 结构：
 * {
 *   "targets": [
 *     {
 *       "object": "ContactObj",                       // 对象 apiName
 *       "keyField": "email",                           // 幂等键字段（filter 用）
 *       "columns": [9, 10],                            // 池内哪些列拼成键值，按顺序用 join 连
 *       "join": "@",                                   // 可选，默认 ""
 *       "sources": ["package/.../CreateContactBatch__c.function.groovy"],
 *       "extraValues": ["张三@example.com"]            // 可选：池已被删掉的补测行、单条函数的常量等
 *     }
 *   ]
 * }
 *
 * 注意：池里被临时追加又删除的补测行、以及单条函数里的 `String xxx = "..."` 常量，
 *       不在 sampleRows 里，必须写进 extraValues，否则清理会漏删。
 */
const fs = require('fs');
const path = require('path');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i === -1 ? null : (process.argv[i + 1] || null);
}
const specPath = arg('spec');
const outDir = arg('out') || '.';
if (!specPath) {
  console.error('用法: node extract_sample_names.js --spec <spec.json> --out <目录>');
  process.exit(2);
}
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
// 池文件路径按「运行时 cwd」解析（不是 spec 文件所在目录），便于在工程根目录直接调用
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

function poolRows(file) {
  const resolved = path.resolve(process.cwd(), file);
  if (!fs.existsSync(resolved)) throw new Error('池文件不存在: ' + resolved);
  const src = fs.readFileSync(resolved, 'utf8');
  const mark = 'List sampleRows = [';
  const s = src.indexOf(mark);
  if (s === -1) throw new Error('未找到 sampleRows 池: ' + file);
  const block = src.slice(s, src.indexOf(']', s));
  return [...block.matchAll(/"([^"]+)"/g)].map(m => m[1]).filter(r => r.includes('|')).map(r => r.split('|'));
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const report = [];
for (const t of spec.targets) {
  let keys = [];
  for (const file of t.sources) {
    for (const cols of poolRows(file)) {
      const miss = (t.columns || []).filter(ci => ci >= cols.length);
      if (miss.length) throw new Error(`${file} 行列数不足，缺列 ${miss.join(',')}`);
      keys.push((t.columns || [0]).map(ci => cols[ci].trim()).join(t.join || ''));
    }
  }
  keys = keys.concat(t.extraValues || []);
  const unique = [...new Set(keys)];
  if (unique.length !== keys.length) {
    console.log(`⚠️ ${t.object} 名单存在重复（${keys.length} → ${unique.length}），重复键会少算条数`);
  }

  const filterFile = path.join(outDir, `filter-${t.object}.json`);
  fs.writeFileSync(filterFile, JSON.stringify([{ field_name: t.keyField, operator: 'in', field_values: unique }]));

  const groovyFile = path.join(outDir, `names-${t.object}.groovy.txt`);
  const lines = chunk(unique, 4).map(c => '    ' + c.map(v => JSON.stringify(v)).join(', '));
  fs.writeFileSync(groovyFile, `List<String> ${t.object.charAt(0).toLowerCase() + t.object.slice(1)}Keys = [\n${lines.join(',\n')}\n]`);

  report.push({ object: t.object, keyField: t.keyField, count: unique.length, filterFile, groovyFile });
}

fs.writeFileSync(path.join(outDir, 'cleanup-manifest.json'), JSON.stringify(report, null, 2));
console.log('清理名单提取结果:');
report.forEach(r => console.log(`  ${r.object} 按 ${r.keyField} → ${r.count} 条 | filter: ${r.filterFile}`));
console.log(`\ndry-run 命令（逐个执行，命中数必须等于上面的条数）:`);
report.forEach(r => {
  console.log(`  sharedev data record query-by-fields --object ${r.object} --fields "_id,${r.keyField}" \\`);
  console.log(`    --filter "$(cat ${r.filterFile})" --limit 1 --offset 0`);
});
console.log(`\n合计 ${report.reduce((s, r) => s + r.count, 0)} 条`);
