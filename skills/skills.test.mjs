// Lint for the plugin's skills: front matter, links, tool flags against docs/contracts.md,
// quoting of placeholders in shell commands, and the project-agnostic rules.
// Run: cd tools && node --test ../skills
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const skillsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(skillsDir);
const require = createRequire(path.join(repoRoot, 'tools', 'package.json'));
const YAML = require('yaml');

const SKILLS = ['init-repo', 'sync-guidelines', 'publish-designs', 'list-designs'];
const TOOLS = ['build', 'check', 'tokens', 'components', 'inventory', 'index'];
const ROOT_PREFIX = String.raw`(?:\$\{CLAUDE_PLUGIN_ROOT\}|<plugin-root>)`;

const read = (p) => fs.readFileSync(p, 'utf8');
const mdFiles = fs
  .readdirSync(skillsDir, { recursive: true })
  .filter((f) => f.endsWith('.md'))
  .map((f) => path.join(skillsDir, f));

function splitFrontMatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, 'front matter must start on line 1 and close with ---');
  return { meta: YAML.parse(m[1]), body: m[2] };
}

// GitHub-style heading anchors.
function anchors(text) {
  const out = new Set();
  for (const line of text.split('\n')) {
    const m = line.match(/^#{1,6}\s+(.*)$/);
    if (!m) continue;
    out.add(
      m[1]
        .toLowerCase()
        .replace(/`/g, '')
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .trim()
        .replace(/\s/g, '-'),
    );
  }
  return out;
}

// Parse the synopsis blocks of docs/contracts.md into tool -> subcommand -> flag -> {value, required}.
function contractFlags() {
  const text = read(path.join(repoRoot, 'docs', 'contracts.md'));
  const result = {};
  const sectionRe = /^## `([a-z]+)`\n[\s\S]*?```\n([\s\S]*?)```/gm;
  let s;
  while ((s = sectionRe.exec(text))) {
    const tool = s[1];
    if (!TOOLS.includes(tool)) continue;
    const subs = {};
    // A synopsis line starts with the tool name; indented lines continue it.
    const commands = [];
    for (const line of s[2].split('\n')) {
      if (line.startsWith(tool + ' ') || line === tool) commands.push(line);
      else if (/^\s+\S/.test(line) && commands.length) commands[commands.length - 1] += ' ' + line.trim();
    }
    for (const cmd of commands) {
      const rest = cmd.slice(tool.length).trim();
      const first = rest.split(/\s+/)[0];
      const sub = first && !first.startsWith('--') && !first.startsWith('[') ? first : '';
      const flags = (subs[sub] ??= new Map());
      let depth = 0;
      const tokens = rest.match(/\[|\]|[^\s\[\]]+/g) ?? [];
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (t === '[') depth++;
        else if (t === ']') depth--;
        else if (t.startsWith('--')) {
          const next = tokens[i + 1];
          const value = next !== undefined && next !== '[' && next !== ']' && !next.startsWith('--') && next !== '…';
          const prev = flags.get(t);
          flags.set(t, { value, required: (prev?.required ?? false) || depth === 0 });
        }
      }
      // The convention section allows --report on every tool.
      flags.set('--report', { value: true, required: false });
    }
    result[tool] = subs;
  }
  return result;
}

// Every tool invocation in the skills: tool, subcommand, and the argument tokens.
function invocations(text) {
  const re = new RegExp(String.raw`node "${ROOT_PREFIX}/tools/dist/([a-z]+)\.mjs"([^\n\`]*)`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(text))) {
    const args = m[2].match(/"[^"]*"|\S+/g) ?? [];
    const sub = args[0] && !args[0].startsWith('--') && !args[0].startsWith('"') ? args.shift() : '';
    out.push({ tool: m[1], sub, args, raw: m[0] });
  }
  return out;
}

// Shell command lines: fenced code lines and inline code spans that start with a command.
function commandLines(text) {
  const lines = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (fenced) lines.push(line.trim());
    else for (const m of line.matchAll(/`([^`]+)`/g)) lines.push(m[1].trim());
  }
  return lines.filter((l) => /^(node|git|gh|cp|rm|mkdir|grep|mktemp|shasum) /.test(l));
}

test('every skill has a SKILL.md with portable, valid front matter', () => {
  for (const skill of SKILLS) {
    const file = path.join(skillsDir, skill, 'SKILL.md');
    assert.ok(fs.existsSync(file), `${skill}/SKILL.md exists`);
    const { meta, body } = splitFrontMatter(read(file));
    assert.deepEqual(Object.keys(meta).sort(), ['description', 'name'], `${skill}: only name and description`);
    assert.equal(meta.name, skill);
    assert.equal(typeof meta.description, 'string');
    assert.ok(meta.description.length >= 200 && meta.description.length <= 1536, `${skill}: description length`);
    assert.match(meta.description, /Use when/, `${skill}: says when to use it`);
    assert.ok((meta.description.match(/"[^"]+"/g) ?? []).length >= 3, `${skill}: example trigger sentences`);
    assert.ok(body.split('\n').length < 200, `${skill}: SKILL.md stays short`);
    assert.ok(body.includes('${CLAUDE_PLUGIN_ROOT}/skills/conventions.md'), `${skill}: points at the conventions`);
  }
});

test('SKILL.md bodies use no $ substitutions other than the plugin root', () => {
  for (const skill of SKILLS) {
    const { body } = splitFrontMatter(read(path.join(skillsDir, skill, 'SKILL.md')));
    const stray = body.replaceAll('${CLAUDE_PLUGIN_ROOT}', '').match(/\$\S*/g);
    assert.equal(stray, null, `${skill}: stray $ in body: ${stray}`);
  }
});

// Markdown prose only: fenced blocks and inline code removed.
const prose = (text) => text.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');

test('relative links and anchors resolve', () => {
  for (const file of mdFiles) {
    const text = read(file);
    for (const m of prose(text).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^[a-z]+:/.test(target) || target.startsWith('<')) continue;
      const [rel, anchor] = target.split('#');
      const dest = rel ? path.resolve(path.dirname(file), rel) : file;
      assert.ok(fs.existsSync(dest), `${path.relative(skillsDir, file)}: link ${target}`);
      if (anchor) assert.ok(anchors(read(dest)).has(anchor), `${path.relative(skillsDir, file)}: anchor ${target}`);
    }
    for (const m of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/(skills\/[A-Za-z0-9_./-]+)/g)) {
      assert.ok(fs.existsSync(path.join(repoRoot, m[1])), `${path.relative(skillsDir, file)}: ${m[1]}`);
    }
  }
});

test('tool invocations match docs/contracts.md', () => {
  const contract = contractFlags();
  assert.deepEqual(Object.keys(contract).sort(), [...TOOLS].sort(), 'contracts define every tool');
  let count = 0;
  for (const file of mdFiles) {
    const where = path.relative(skillsDir, file);
    for (const inv of invocations(read(file))) {
      count++;
      const subs = contract[inv.tool];
      assert.ok(subs, `${where}: unknown tool ${inv.tool}`);
      const flags = subs[inv.sub];
      assert.ok(flags, `${where}: unknown subcommand "${inv.sub}" of ${inv.tool}`);
      const seen = new Set();
      for (let i = 0; i < inv.args.length; i++) {
        const a = inv.args[i];
        assert.ok(a.startsWith('--'), `${where}: unexpected argument ${a} in ${inv.raw}`);
        const spec = flags.get(a);
        assert.ok(spec, `${where}: ${inv.tool} ${inv.sub} has no flag ${a}`);
        seen.add(a);
        if (spec.value) {
          const v = inv.args[++i];
          assert.ok(v && /^"[^"]*"$/.test(v), `${where}: ${a} needs a double-quoted value in ${inv.raw}`);
        }
      }
      for (const [flag, spec] of flags) {
        if (spec.required) assert.ok(seen.has(flag), `${where}: ${inv.tool} ${inv.sub} misses ${flag}`);
      }
    }
  }
  assert.ok(count >= 10, 'the skills call the tools');
});

test('every placeholder in a shell command is inside double quotes', () => {
  for (const file of mdFiles) {
    for (const line of commandLines(read(file))) {
      const outside = line.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
      assert.doesNotMatch(outside, /<[a-z]/i, `${path.relative(skillsDir, file)}: unquoted placeholder in: ${line}`);
    }
  }
});

test('the skills stay project-agnostic', () => {
  const allowedHosts = new Set(['github.com', 'claude.ai', 'designtokens.org', 'code.claude.com']);
  for (const file of mdFiles) {
    const text = read(file);
    const where = path.relative(skillsDir, file);
    for (const m of text.matchAll(/https?:\/\/[^\s)\]>"'`]+/g)) {
      const url = new URL(m[0].replace(/<[^>]*$/, 'x'));
      assert.ok(allowedHosts.has(url.hostname), `${where}: unexpected link ${m[0]}`);
      if (url.hostname === 'github.com') {
        assert.match(m[0], /^https:\/\/github\.com\/<?$|^https:\/\/github\.com\/</, `${where}: GitHub links use placeholders: ${m[0]}`);
      }
      if (url.hostname === 'claude.ai') {
        assert.match(m[0], /^https:\/\/claude\.ai\/(customize\/plugins)?$/, `${where}: no real canvas links: ${m[0]}`);
      }
    }
    assert.doesNotMatch(text, /\/Users\/|\/home\/[a-z]/, `${where}: no local paths`);
  }
});

test('every --assets folder a skill passes to build is created first', () => {
  for (const skill of SKILLS) {
    const dir = path.join(skillsDir, skill);
    const text = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => read(path.join(dir, f))).join('\n');
    for (const inv of invocations(text).filter((i) => i.tool === 'build')) {
      const k = inv.args.indexOf('--assets');
      if (k === -1) continue;
      const folder = inv.args[k + 1];
      assert.ok(text.includes(`mkdir -p ${folder}`), `${skill}: build --assets ${folder} needs a "mkdir -p ${folder}" (build exits 2 on a missing folder)`);
    }
  }
});

test('source clones check out only the configured folders and the root files', () => {
  for (const file of mdFiles) {
    for (const line of commandLines(read(file)).filter((l) => l.includes('sparse-checkout set'))) {
      assert.match(line, /sparse-checkout set --no-cone -- '\/\*' '!\/\*\/' "\//, `${path.relative(skillsDir, file)}: cone mode also checks out files beside each parent folder: ${line}`);
    }
  }
});
