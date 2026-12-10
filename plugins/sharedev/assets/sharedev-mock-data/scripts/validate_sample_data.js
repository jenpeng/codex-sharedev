#!/usr/bin/env node
/**
 * 样例数据池静态校验器（sharedev-mock-data 技能配套脚本）
 *
 * 用法：
 *   node validate_sample_data.js --pool <函数.groovy> --meta <对象describe.md> --schema <schema.json>
 *
 * 校验内容：
 *   1. 池行数与 schema.expectRows 一致
 *   2. 每行列数 = schema.columns 长度（列值禁止包含分隔符与 "]"）
 *   3. 各列按 check 校验：text / pattern / option（对象 Options 原文）/ dict（短键→值且该值 ∈ Options）
 *   4. unique 列跨行唯一
 *   5. derived 列按模板公式重算，校验长度与跨行唯一（电话 / 统一社会信用代码 / 邮箱）
 *   6. notConflictWith 列出的既有数据名称不得与池内首列重复（否则幂等互相干扰）
 *   7. 选项列覆盖度汇总（池内用到几个值 / 对象共几个选项）
 *
 * 退出码：0 通过；1 存在缺陷；2 用法或解析失败
 */
const fs = require('fs');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i === -1 ? null : (process.argv[i + 1] || null);
}

const poolPath = arg('pool');
const metaPath = arg('meta');
const schemaPath = arg('schema');
if (!poolPath || !metaPath || !schemaPath) {
  console.error('用法: node validate_sample_data.js --pool <groovy> --meta <object.md> --schema <schema.json>');
  process.exit(2);
}

const src = fs.readFileSync(poolPath, 'utf8');
const metaLines = fs.readFileSync(metaPath, 'utf8').split('\n');
const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
const delim = schema.delimiter || '|';
const errors = [];
const metaCache = new Map();
const literalCache = new Map();

/** 取声明字面量块：从 mark 起找到第一个 "]"（池值禁止含 "]"） */
function literalBlock(mark) {
  if (literalCache.has(mark)) return literalCache.get(mark);
  const s = src.indexOf(mark);
  if (s === -1) { errors.push(`未找到声明: ${mark}`); literalCache.set(mark, null); return null; }
  const e = src.indexOf(']', s);
  const block = e === -1 ? null : src.slice(s, e);
  if (block === null) errors.push(`声明未闭合: ${mark}`);
  literalCache.set(mark, block);
  return block;
}

function parseMap(varName) {
  const block = literalBlock('Map ' + varName + ' = [');
  if (!block) return null;
  const out = {};
  for (const m of block.matchAll(/"([^"]+)"\s*:\s*"([^"]+)"/g)) out[m[1]] = m[2];
  return out;
}

function parseList(varName) {
  const block = literalBlock('List ' + varName + ' = [');
  if (!block) return null;
  return [...block.matchAll(/"([^"]+)"/g)].map(m => m[1]);
}

/** 对象元数据中该字段 Options 的取值集合 */
function optionsOf(field) {
  if (metaCache.has(field)) return metaCache.get(field);
  const line = metaLines.find(l => l.startsWith('| ' + field + ' '));
  if (!line) { errors.push(`对象元数据中不存在字段: ${field}`); metaCache.set(field, null); return null; }
  const cells = line.split('|');
  const optionCell = cells[cells.length - 2] || '';
  const values = new Set();
  for (const m of optionCell.matchAll(/\(([^)]+)\)/g)) values.add(m[1].trim());
  if (values.size === 0) { errors.push(`字段 ${field} 在元数据中没有 Options（可能不是选项字段）`); metaCache.set(field, null); return null; }
  metaCache.set(field, values);
  return values;
}

// ---- 解析数据池 ----
const poolBlock = literalBlock('List ' + (schema.poolVar || 'sampleRows') + ' = [');
if (!poolBlock) { console.error('无法定位数据池，终止'); process.exit(2); }
const allStrings = [...poolBlock.matchAll(/"([^"]+)"/g)].map(m => m[1]);
const rows = allStrings.filter(s => s.includes(delim));
if (rows.length !== allStrings.length) {
  errors.push(`池中存在 ${allStrings.length - rows.length} 项不含分隔符 "${delim}" 的元素，列定义无法对齐`);
}

const colLabel = c => c.key || c.field || '列' + c.check;
const uniqueMaps = new Map();
const coverage = new Map();
schema.columns.forEach(c => { if (c.unique) uniqueMaps.set(colLabel(c), new Map()); });
schema.columns.filter(c => c.check === 'option' || c.check === 'dict').forEach(c => { if (!coverage.has(c.field)) coverage.set(c.field, new Set()); });

// ---- 逐行逐列校验 ----
rows.forEach((row, idx) => {
  const cols = row.split(delim);
  if (cols.length !== schema.columns.length) {
    errors.push(`行${idx} 列数=${cols.length}，期望 ${schema.columns.length}：${row.slice(0, 30)}…`);
    return;
  }
  schema.columns.forEach((col, ci) => {
    const v = (cols[ci] || '').trim();
    const label = colLabel(col);
    if (!v) { errors.push(`行${idx} ${label} 为空`); return; }

    if (col.check === 'text') {
      if (col.minLength && v.length < col.minLength) errors.push(`行${idx} ${label} 长度 ${v.length} < ${col.minLength}`);
    } else if (col.check === 'pattern') {
      if (!new RegExp(col.pattern).test(v)) errors.push(`行${idx} ${label} 不匹配 ${col.pattern}：${v}`);
    } else if (col.check === 'option') {
      const set = optionsOf(col.field);
      if (set) {
        if (!set.has(v)) errors.push(`行${idx} ${label} 值 "${v}" 不在 ${col.field} 的 Options 内`);
        coverage.get(col.field).add(v);
      }
    } else if (col.check === 'dict') {
      const dict = parseMap(col.dictVar);
      if (!dict) return;
      const mapped = dict[v];
      if (!mapped) { errors.push(`行${idx} ${label} 短键 "${v}" 不在字典 ${col.dictVar} 内`); return; }
      const set = optionsOf(col.field);
      if (set) {
        if (!set.has(mapped)) errors.push(`行${idx} ${label} 字典值 ${mapped} 不在 ${col.field} 的 Options 内`);
        coverage.get(col.field).add(mapped);
      }
    }

    if (col.unique) {
      const map = uniqueMaps.get(label);
      if (map.has(v)) errors.push(`${label} 跨行重复："${v}" 出现在行${map.get(v)} 与行${idx}`);
      map.set(v, idx);
    }
  });
});

// ---- 派生列按模板公式重算 ----
function applyDerived(d) {
  const uniq = new Map();
  let sample = '';
  rows.forEach((row, idx) => {
    const cols = row.split(delim);
    let val = null;
    if (d.formula === 'telPoolStride') {
      const pool = parseList(d.poolVar);
      if (!pool) return;
      val = pool[idx % pool.length] + String(d.base + idx * d.stride);
    } else if (d.formula === 'creditFromArea') {
      const pairs = parseList(d.pairPoolVar);
      const checks = parseList(d.checkPoolVar);
      if (!pairs || !checks) return;
      val = d.head + cols[d.areaColIndex] + d.bodyPrefix + String(d.base + idx) + pairs[idx % pairs.length] + checks[idx % checks.length];
    } else if (d.formula === 'mailFromDomain') {
      const pool = parseList(d.poolVar);
      if (!pool) return;
      val = pool[idx % pool.length] + '@' + cols[d.domainColIndex];
    } else {
      errors.push(`未知派生公式: ${d.formula}`);
      return;
    }
    if (idx === 0 || idx === rows.length - 1) sample += ` [${idx}]=${val}`;
    if (d.length && val.length !== d.length) errors.push(`行${idx} 派生 ${d.name} 长度=${val.length} 期望 ${d.length}：${val}`);
    if (d.unique) {
      if (uniq.has(val)) errors.push(`派生 ${d.name} 跨行重复：${val}（行${uniq.get(val)} 与行${idx}）`);
      uniq.set(val, idx);
    }
  });
  return { count: uniq.size || rows.length, sample };
}

const derivedResults = (schema.derived || []).map(d => ({ name: d.name, stat: applyDerived(d) }));

// ---- 行数与既有数据冲突 ----
if (schema.expectRows && rows.length !== schema.expectRows) {
  errors.push(`池行数=${rows.length}，期望 ${schema.expectRows}`);
}
(schema.notConflictWith || []).forEach(name => {
  if (rows.some(r => r.split(delim)[0].trim() === name)) errors.push(`与既有数据重名，幂等会互相干扰：${name}`);
});

// ---- 输出 ----
console.log(`函数: ${poolPath.split('/').pop()} | 元数据: ${metaPath.split('/').pop()} | 池行数: ${rows.length} | 列定义: ${schema.columns.length}`);
uniqueMaps.forEach((map, label) => console.log(`唯一列 ${label}: 去重后 ${map.size} 个`));
coverage.forEach((set, field) => {
  const all = optionsOf(field);
  console.log(`选项覆盖 ${field}: ${set.size}/${all ? all.size : '?'} -> ${[...set].sort().join(',')}`);
});
derivedResults.forEach(r => console.log(`派生列 ${r.name}: 唯一 ${r.stat.count} 个${r.stat.sample}`));

if (errors.length) {
  console.log(`\n❌ 缺陷 ${errors.length} 项:`);
  errors.forEach(e => console.log('  - ' + e));
  process.exit(1);
}
console.log('\n✅ 静态校验全部通过');
