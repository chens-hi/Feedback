#!/usr/bin/env node
/**
 * 迁移 Issue 状态标签：7 个状态精简为 5 个
 *
 * 合并规则：
 *   status: 已确认 → status: 进行中
 *   status: 暂缓   → status: 不处理
 *   status: 不修复 → status: 不处理
 * 并删除被合并的旧标签。
 *
 * 用法：
 *   GITHUB_TOKEN=xxx REPO=owner/feedback node scripts/migrate_status_labels.js
 */
const TOKEN = process.env.GITHUB_TOKEN;
const REPO = process.env.REPO;

const BASE = `https://api.github.com/repos/${REPO}`;
const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json',
  'User-Agent': 'migrate-status-labels',
};

// 迁移映射：旧状态 → 新状态
const MIGRATE = {
  'status: 已确认': 'status: 进行中',
  'status: 暂缓': 'status: 不处理',
  'status: 不修复': 'status: 不处理',
};
const REMOVE = Object.keys(MIGRATE); // 待删除的旧标签
const NEW_LABEL = { name: 'status: 不处理', color: '8250df', description: '暂缓 / 不修复' };

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, { ...options, headers: HEADERS });
  if (!res.ok) {
    // 幂等处理：标签已存在 / 已删除 视为成功
    if (res.status === 422) return null;
    throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function fetchAllIssues() {
  const issues = [];
  for (let page = 1; ; page++) {
    const data = await api(`/issues?state=all&per_page=100&page=${page}`);
    if (!Array.isArray(data) || data.length === 0) break;
    issues.push(...data);
    if (data.length < 100) break;
  }
  return issues;
}

(async () => {
  if (!TOKEN || !REPO) {
    console.error('缺少 GITHUB_TOKEN 或 REPO 环境变量');
    process.exit(1);
  }

  // 1. 创建新标签
  console.log(`创建 ${NEW_LABEL.name} ...`);
  await api('/labels', { method: 'POST', body: JSON.stringify(NEW_LABEL) });

  // 2. 迁移 Issue 标签
  const issues = await fetchAllIssues();
  let migrated = 0;
  for (const issue of issues) {
    if (issue.pull_request) continue;
    const names = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
    const hasOld = names.some((n) => REMOVE.includes(n));
    if (!hasOld) continue;
    const next = new Set(names);
    for (const old of names) {
      if (MIGRATE[old]) next.add(MIGRATE[old]);
      if (REMOVE.includes(old)) next.delete(old);
    }
    await api(`/issues/${issue.number}/labels`, { method: 'PUT', body: JSON.stringify([...next]) });
    migrated++;
    console.log(`  #${issue.number}: ${names.join(', ')} → ${[...next].join(', ')}`);
  }
  console.log(`已迁移 ${migrated} 个 Issue`);

  // 3. 删除旧标签
  for (const name of REMOVE) {
    console.log(`删除 ${name} ...`);
    await api(`/labels/${encodeURIComponent(name)}`, { method: 'DELETE' });
  }

  console.log('完成');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
