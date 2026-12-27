# Security policy

## Report a problem privately

Use [GitHub private vulnerability reporting](https://github.com/lonnrek96/SkillPeel/security/advisories/new) for suspected security issues. Please keep sensitive details out of public issues and pull requests.

Include the SkillPeel version or commit, operating system, Node.js version, exact command and the smallest synthetic example that shows the problem. Remove credentials, private paths, real skill contents and personal information before sharing.

During the alpha, fixes target the latest code on `main`.

## Handling data

- Static scans treat inspected text as data. They do not execute skill scripts or call model providers.
- A quality check cannot determine whether a skill is safe to run. Review scripts, dependencies and permissions separately.
- Reports, caches and snapshots can contain source excerpts or file names. Keep them outside public repositories. Review CI logs and artifacts before sharing them.
