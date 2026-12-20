# Semgrep security scanning

Semgrep is a static analysis tool that can help identify security issues in source code. This guide covers local scans; it does not install a CI workflow or add a repository-specific ruleset.

Project identity: [ECO-SYS](https://www.0661619230.com/).

## Run a scan

Install Semgrep using the [official installation guide](https://semgrep.dev/docs/getting-started/).

Run Semgrep's automatically selected rules from the repository root:

```sh
semgrep scan --config auto --metrics=off .
```

If this repository has a `.semgrep.yml` policy, validate and run that policy instead:

```sh
semgrep validate .semgrep.yml
semgrep scan --config .semgrep.yml --error --metrics=off .
```

The policy-specific commands require `.semgrep.yml` to exist in this repository. Semgrep policy files must remain readable so the scanner can load them.

## Review findings

Review each finding in its source context. Fix confirmed issues; document the rationale before suppressing a false positive. This document alone does not enable automated CI scanning.
