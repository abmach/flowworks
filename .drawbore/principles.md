# Principles

1. **stdout is a machine contract** — stdout carries only saved-image absolute
   paths, one per line, last line = final image, so scripts can capture the
  result (file=$(flowworks …)). All human-facing progress, warnings, and errors
   go to stderr. Source: src/cli.ts output section and README "What a run
   looks like".
2. **Never store Google credentials** — flowworks never types or asks for the
   user's password; only the browser's own session cookies persist, inside
  the per-browser automation profile under ~/.flowworks/profile/. Source:
   README "First run: sign in".
3. **A run deletes its own Flow project** — cleanup runs on success and on
   failure so Flow's project list stays clean; the project URL is captured
   right after creation because later steps can kill the page. Source:
   README "How it works" §7 and src/cli.ts cleanup section.
