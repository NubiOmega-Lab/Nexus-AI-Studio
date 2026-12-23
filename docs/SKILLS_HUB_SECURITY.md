# GitHub Agent Skills Hub — Security and Adoption Policy

## Distinctions
- Skill: instructions/resources describing a task.
- Native tool: deterministic local operation exposed by NEXUS.
- Provider adapter: authenticated API integration.
- Repository: source container that may include code, scripts, workflows or a full application.

Do not assume every repository is a compatible Agent Skill.

## Intake
1. Accept repository URL or local package.
2. Fetch metadata and pin immutable commit SHA.
3. Inspect SKILL.md and all referenced files.
4. Identify scripts, dependencies, install hooks, binaries and network calls.
5. Detect license and attribution obligations.
6. Scan known vulnerabilities and suspicious patterns.
7. Check Windows compatibility and required runtimes.
8. Produce human-readable inspection report.
9. Default scripts/network access to disabled.
10. Require user approval for install and separate approval for execution permissions.

## Runtime
- Run approved scripts in restricted worker/container where available.
- Restrict filesystem to a temporary skill workspace and explicit project inputs/outputs.
- Deny network by default; allowlist exact domains if needed.
- Set CPU, memory, time and output-size limits.
- No access to credential store.
- No arbitrary child process unless specifically reviewed and approved.
- Validate all outputs before importing to project.
- Log skill version, commit, hash, agent, permission set and execution result.

## Update
Updates are new versions, not silent replacements. Re-scan and re-approve permission changes. Pin dependencies and preserve rollback.

## License
Do not copy/adapt source code until license is identified and compatible. Unknown license means do not incorporate code; skill may be inspected as a reference subject to repository terms.
