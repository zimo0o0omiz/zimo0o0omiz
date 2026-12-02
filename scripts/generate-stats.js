#!/usr/bin/env node
'use strict';

/**
 * 通过 GitHub GraphQL API 统计公开数据，生成静态 SVG 卡片。
 * 不依赖任何第三方服务，产物提交进仓库，README 用相对路径引用。
 *
 * 环境变量:
 *   GITHUB_TOKEN / STATS_TOKEN  必填，用于调用 GraphQL API
 *   GITHUB_REPOSITORY_OWNER     可选，未设置时从 git remote 解析
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const API_ENDPOINT = 'https://api.github.com/graphql';
const TOKEN = process.env.STATS_TOKEN || process.env.GITHUB_TOKEN;
const OUTPUT_PATH = process.env.STATS_OUTPUT
    ? path.resolve(process.env.STATS_OUTPUT)
    : path.join(__dirname, '..', 'assets', 'stats.svg');

function resolveLogin() {
    if (process.env.GITHUB_REPOSITORY_OWNER) {
        return process.env.GITHUB_REPOSITORY_OWNER;
    }
    try {
        const remote = execSync('git config --get remote.origin.url', { encoding: 'utf8' }).trim();
        const match = remote.match(/github\.com[:/]([^/]+)\//);
        if (match) {
            return match[1];
        }
    } catch (err) {
        console.error('读取 git remote 失败: ' + err.message);
    }
    throw new Error('无法确定 GitHub 用户名，请设置环境变量 GITHUB_REPOSITORY_OWNER');
}

async function gql(query, variables) {
    const res = await fetch(API_ENDPOINT, {
        method: 'POST',
        headers: {
            Authorization: `bearer ${TOKEN}`,
            'Content-Type': 'application/json',
            'User-Agent': 'zimo0o0omiz-profile-stats',
        },
        body: JSON.stringify({ query, variables }),
    });
    const text = await res.text();
    if (!res.ok) {
        throw new Error(`GitHub API 返回 ${res.status}: ${text}`);
    }
    const json = JSON.parse(text);
    if (json.errors) {
        throw new Error('GraphQL 错误: ' + JSON.stringify(json.errors));
    }
    return json.data;
}

async function fetchUserStats(login) {
    const data = await gql(
        `query($login: String!) {
            user(login: $login) {
                login
                followers { totalCount }
                repositoriesContributedTo(
                    first: 1
                    contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]
                ) { totalCount }
                contributionsCollection {
                    totalCommitContributions
                    restrictedContributionsCount
                    totalIssueContributions
                    totalPullRequestContributions
                }
            }
        }`,
        { login }
    );
    return data.user;
}

async function fetchTotalStars(login) {
    let stars = 0;
    let cursor = null;
    let hasNext = true;
    while (hasNext) {
        const data = await gql(
            `query($login: String!, $cursor: String) {
                user(login: $login) {
                    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $cursor) {
                        pageInfo { hasNextPage endCursor }
                        nodes { stargazerCount }
                    }
                }
            }`,
            { login, cursor }
        );
        const repos = data.user.repositories;
        for (const repo of repos.nodes) {
            stars += repo.stargazerCount;
        }
        hasNext = repos.pageInfo.hasNextPage;
        cursor = repos.pageInfo.endCursor;
    }
    return stars;
}

const numberFormat = new Intl.NumberFormat('en-US');
const fmt = (n) => numberFormat.format(n);

function escapeXml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
    }[ch]));
}

const ICONS = {
    star: '<path d="M8 1.2 9.7 5.7l4.9.2-3.8 3 1.3 4.6L8 10.8 3.9 13.5l1.3-4.6-3.8-3 4.9-.2Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
    commit: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M1 8h4.2M10.8 8H15"/><circle cx="8" cy="8" r="3"/></g>',
    pr: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3" r="1.8"/><circle cx="12" cy="13" r="1.8"/><path d="M4 4.8V13"/><path d="M12 11.2V7a2 2 0 0 0-2-2H7.6"/><path d="m9.4 3-2 2 2 2"/></g>',
    issue: '<g fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.3"/><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none"/></g>',
    contributed: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="6.2"/><path d="M8 5v6M5 8h6"/></g>',
};

function icon(kind, x, row) {
    return `<g class="icon" transform="translate(${x}, ${row - 13})">${ICONS[kind]}</g>`;
}

function statRow(kind, label, value, iconX, valueX, row) {
    return [
        icon(kind, iconX, row),
        `<text class="label" x="${iconX + 23}" y="${row}">${escapeXml(label)}</text>`,
        `<text class="value" text-anchor="end" x="${valueX}" y="${row}">${escapeXml(value)}</text>`,
    ].join('\n  ');
}

function buildSvg(stats) {
    const fontStack = "-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif";
    const updated = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

    const leftRows = [
        statRow('star', 'Stars', fmt(stats.stars), 25, 235, 70),
        statRow('commit', 'Commits', fmt(stats.commits), 25, 235, 105),
        statRow('pr', 'Pull Requests', fmt(stats.prs), 25, 235, 140),
    ];
    const rightRows = [
        statRow('issue', 'Issues', fmt(stats.issues), 260, 470, 70),
        statRow('contributed', 'Contributed to', fmt(stats.contributed), 260, 470, 105),
    ];

    return `<svg xmlns="http://www.w3.org/2000/svg" width="495" height="195" viewBox="0 0 495 195" fill="none" role="img" aria-label="${escapeXml(stats.login)}'s GitHub Stats">
  <style>
    svg {
      --bg: #fffefe;
      --border: #e4e2e2;
      --text: #333333;
      --muted: #8b949e;
      --title: #2f80ed;
      --icon: #4d4d4d;
    }
    @media (prefers-color-scheme: dark) {
      svg {
        --bg: #0d1117;
        --border: #30363d;
        --text: #c9d1d9;
        --muted: #8b949e;
        --title: #58a6ff;
        --icon: #c9d1d9;
      }
    }
    .title { font: 600 18px ${fontStack}; fill: var(--title); }
    .label { font: 600 14px ${fontStack}; fill: var(--text); }
    .value { font: 700 14px ${fontStack}; fill: var(--text); }
    .foot { font: 400 11px ${fontStack}; fill: var(--muted); }
    .bg { fill: var(--bg); stroke: var(--border); }
    .icon { color: var(--icon); }
  </style>
  <rect class="bg" x="0.5" y="0.5" width="494" height="194" rx="4.5"/>
  <text class="title" x="25" y="37">${escapeXml(stats.login)}'s GitHub Stats</text>
  ${leftRows.join('\n  ')}
  ${rightRows.join('\n  ')}
  <text class="foot" x="25" y="178">Updated: ${updated}</text>
</svg>
`;
}

(async () => {
    if (!TOKEN) {
        throw new Error('缺少 GITHUB_TOKEN 或 STATS_TOKEN 环境变量');
    }
    const login = resolveLogin();
    console.log(`正在统计 ${login} 的 GitHub 数据...`);

    const user = await fetchUserStats(login);
    if (!user) {
        throw new Error(`找不到 GitHub 用户: ${login}`);
    }
    const stars = await fetchTotalStars(login);
    const contributions = user.contributionsCollection;

    const stats = {
        login: user.login,
        stars,
        commits: contributions.totalCommitContributions + contributions.restrictedContributionsCount,
        prs: contributions.totalPullRequestContributions,
        issues: contributions.totalIssueContributions,
        contributed: user.repositoriesContributedTo.totalCount,
    };

    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, buildSvg(stats), 'utf8');

    console.log('统计结果:', stats);
    console.log(`已生成 ${OUTPUT_PATH}`);
})().catch((err) => {
    console.error('生成统计卡片失败:', err.message);
    process.exit(1);
});
