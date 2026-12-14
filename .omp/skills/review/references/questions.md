# How to ask: one unit per page

Every skill ends a choice turn in a rendered form (decision 0004). This file says
how to collect several decisions without spending one model turn per decision
(decision 0008).

## The rule

**One form carries all pending decidable units at once, with one unit per page.**
A unit is one decision the developer can take or refuse as a whole, with
everything needed to decide it visible on that page: the proposal, its evidence,
the target, and the cost of each option.

A unit is one of:

| Kind of unit | Example |
| --- | --- |
| One record | a glossary entry, a principle, one decision, one current-behavior line |
| One finding | a review item with its `path:line`, severity, effort, and fix |
| One scope question | a Change Brief purpose, boundary, change point, or acceptance condition |
| One release action | the commit, the push, the tag |
| One scaffolding answer | the package name, the repository path |

Six glossary entries are six units. Eleven findings are eleven units. The six
artifact files a discovery pass can write are six units, not one.

A unit may be **multi-valued** when its options are independent: one checkbox
group selecting several options is one unit with one answer (the set chosen),
not several units. Split into separate units only when the parts can be
decided separately — refuse one without refusing the others. When in doubt
whether options interfere, treat the unit as single-valued and let the
developer say otherwise in free text.

Worked example: *which* improvements to pursue (several, independently) is one
multi-valued checkbox unit; *in what sequence* is a different decision whose
options depend on that selection, so it is the next unit on its own page with
its own apply/edit/skip/discuss group. One page carries exactly one decision
group: a second group on the same page is a second unit that belongs on its
own page, however related the two decisions feel.

Discuss-first cannot be a value inside a checkbox group: selected values are
the answer, and a checked "discuss" would be ambiguous. On a multi-valued
unit the developer discusses first by selecting nothing and saying so in the
free-text field, or the agent asks a separate preceding discuss unit. Never
add discuss as one of the checkbox options.

## One form, one submission

- Put every pending unit in **one `<form>`**.
- Represent each unit as a **top-level `<fieldset>`**. When the harness supports
  a tabbed form, two or more top-level fieldsets appear as one tab per unit and
  a Review tab. A field outside the fieldsets becomes another tab.
- Give every control a unique `name`; two units cannot share one control name.
- Keep the unit's context inside its fieldset so the page carries the complete
  decision.
- Let the developer review and submit the whole form in one interaction. Do not
  end the model turn after each page and do not request another form for the
  next unit.

Never emit multiple `<form>` elements: the question tool consumes only the
first form. The fieldsets are pages within that one form.

## Page order and map line

Order units by priority, highest first: the unit the developer most needs to
weigh comes first, not the first one the scan happened to produce.

Every page opens with one line, above everything else in its fieldset:

```
Scope question 2 of 7 · 5 remaining · purpose
```

It carries the unit's position, how many remain, and the unit's name. The
developer can see how much is left and stop at any page without wondering
whether the answer settled the whole matter. The line is prose, not a field.

## Field budget

- **At most 7 fields on a page.** A field is a checkbox group, a radio group, a
  text input, a textarea, or a select.
- **At most 3 heavy fields.** A heavy field is a checkbox group with more than
  three choices, a select with more than five options, or a textarea.
- A page over budget is two units. Split it; do not shrink the labels.

## Labels carry text, never summaries

The developer is reading the form to decide, not to be reminded.

- The proposal, its evidence, and the target appear as text **above the fields**.
  They are the reason the question is being asked; the fields only answer it.
- A field label states the option in the words that will be used if it is
  chosen — the record's actual wording, the finding's actual claim. It is never
  a compression of that text into "apply", "yes", or a truncated phrase.
- When an option is a record's text, the label repeats the text or the field is
  followed by that text on the same page. A label the developer cannot judge
  without scrolling up is a label that lost the decision.
- Every page keeps a free-text field, always. Options are a menu, not the menu.
  The field serves both **edit** (replacement wording) and **discuss first**
  (the discussion topic); its label says so, and the selected option decides
  which reading applies.

## The unit page

One fieldset for one unit inside one form:

```html
<form>
  <fieldset>
    <legend>Scope question 2 of 7 · 5 remaining · glossary: "Change Brief"</legend>

    <p><strong>Proposal.</strong> New glossary entry under <code>.drawbore/glossary.md</code>:</p>
    <pre><strong>Change Brief</strong>:
    Transient scope record under .drawbore/work/, shaped by frame and settled
    after acceptance.</pre>

    <p><strong>Evidence.</strong> frame skill line 41 and record skill line 97 both
    describe the artifact; no glossary entry names it yet.</p>

    <label><input type="radio" name="glossary_entry_2" value="apply" checked> Apply as proposed</label>
    <label><input type="radio" name="glossary_entry_2" value="edit"> Edit the wording</label>
    <label><input type="radio" name="glossary_entry_2" value="skip"> Skip — leave glossary.md unchanged</label>
    <label><input type="radio" name="glossary_entry_2" value="discuss"> Discuss first — do not decide this unit yet</label>

    <label>Wording to use instead (edit), or what to discuss (discuss first)
      <textarea name="glossary_entry_2_text" rows="4"></textarea></label>
  </fieldset>
</form>
```

The shape is always the same, whatever the skill:

1. the map line as the fieldset legend or the first paragraph;
2. the proposal and its evidence, as text;
3. exactly one decision group for the unit on this page — apply, edit, skip,
   or discuss (see below); a second decision group is a second unit and gets
   its own page;
4. one free-text field — replacement wording for edit, discussion topic for
   discuss — mandatory whenever a wording decision is possible.

## Apply, edit, skip, discuss

- **Apply** approves exactly the text displayed above the fields. Not a
  paraphrase of it, not the skill's summary of it.
- **Edit** is a request for different wording, never consent to write. Collect
  edit requests from the submitted form, then display the revised proposals in
  a second form containing only those revisions, one unit per page, and obtain
  explicit approval before writing. This follow-up turn happens only when the
  developer requested an edit.
- **Skip** changes nothing and settles that unit only. A skipped record is still
  an existing path: never delete a file because its unit was skipped.
- **Discuss first** defers that unit for conversation. It is neither consent
  nor rejection: the form's other units settle as answered, no change is
  written for the deferred unit, and the agent discusses it with the developer
  and re-presents it in a later form. The developer states the topic in the
  unit's free-text field (or the harness's Other text, when it supplies one
  separately); read that text as the discussion topic when discuss is
  selected. If no topic is given, the agent asks what to discuss before
  re-presenting the unit. Discuss is an explicit option, not the free-text
  fallback: free text without discuss selected says what to do instead, while
  discuss says only "not yet, talk first" — plus, in the free-text field,
  about what.
- A **free-text answer** that is not one of the options is read as the answer to
  that unit and confirmed in the same way as an **edit**.

### Atomic bundles

Dependent edits — a new decision, the record it supersedes, the current-truth
artifact it amends, and the index correction — are **one unit on one page**:
one fieldset showing every dependent edit, with one apply/edit/skip/discuss
group for the bundle. The bundle applies all-or-none; there is no per-edit
answer inside it. Discuss on a bundle defers the whole bundle.

### Amending a record

When a proposal amends a record, mechanically decidable defects in the edited
entry are repaired in the same proposal and named in its text, so approval
covers them: a relative link whose target does not exist, an index title that
contradicts the record it names. Defects elsewhere in the notebook are not
touched unless the proposal names them.

## What the developer is answering

The form's pages are the questions. Everything the skill already knows — the
scan result, the file list, the ranked table — is context inside the relevant
unit's fieldset, never re-asked as a field. A ranked table of eleven findings
with one checkbox per row is eleven units wearing one form; the table belongs
to the report, and the unit fieldsets belong to the decisions.

## When there is no form tool

Ask in plain text and stop until the developer answers. Keep the same unit: one
unit per message, the map line first, the proposal and evidence above the
question, and a line inviting wording in the developer's own words.

## What never changes

- The form is mandatory on a choice turn (decision 0004); pagination is not a
  way around the trigger.
- One unit per page is not permission to ask a skill's questions twice: the
  skill's own limit on how many questions it asks still governs.
- The developer's exact wording always wins over the skill's draft.
- An answer approves only the unit it belongs to. Batch submission never turns
  one unit's answer into consent for another unit.
- Discuss first is not consent, not a skip, and not an edit: it settles nothing
  and the unit returns in a later form.
