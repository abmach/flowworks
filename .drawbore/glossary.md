# Glossary

## Google Flow runs

**Flow project**:
The project flowworks creates fresh at the start of every run and deletes at the
end, success or failure. It scopes one prompt's generation, tiles, and
downloads; it is never reused across runs.
_Avoid_: workspace, session (for the Flow project itself)

**Automation profile**:
The per-browser persistent Chrome profile at ~/.flowworks/profile/<browser>/ that
holds the signed-in Google session across runs. One browser never shares
another's profile; the folder name comes from the browser executable.
_Avoid_: user profile, Chrome profile (unqualified)

**Hidden run**:
A --hidden run: a fully rendered, headed browser window parked off-screen
with the WS_EX_TOOLWINDOW style (no taskbar/alt-tab presence) that reopens
visibly only to sign in when the session is missing.
_Avoid_: headless run (headless is a different launch mode flowworks rejects
because Google's risk engine scores its reCAPTCHA tokens too low)

**Nano Banana 3**:
Flow's current flagship image model and flowworks's default (--model's canonical
name). It replaced Nano Banana Pro in Flow's model menu in Dec 2026 and is
the only model exposing a generation-resolution (1k/2k) setting; it also
exposes thinking levels (Low/Medium/High).
_Avoid_: Nano Banana Pro as a current model name (accepted as an alias — see
Nano Banana Pro below)

**Nano Banana 2** (alias):
The pre-rename spelling of the flagship model now named Nano Banana 2.1;
accepted by --model and canonicalized to Nano Banana 2.1.
_Avoid_: treating "Nano Banana 2" as a distinct model

**Nano Banana Pro** (alias):
The former flagship model, removed from Flow's model menu in Dec 2026 when
Nano Banana 3 became the default. --model accepts the name and canonicalizes
it to Nano Banana 3 so existing scripts keep working.
_Avoid_: expecting it to select a distinct model; it selects Nano Banana 3
