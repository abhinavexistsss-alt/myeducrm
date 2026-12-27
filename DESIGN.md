# EduCRM design

## 1. Visual Theme & Atmosphere
One calm window on a cool grey desk. White raised surfaces, black for the one main action, and two warm-to-cool glowing tiles that carry the day's numbers. The brand mark is a ring with a gap: something still open. The gap closes when the promise is kept. The direction came from two screen recordings chosen by the project owner. The mood, depth and dot-matrix numerals were studied; layouts, words, marks and code are our own.

## 2. Color
Tokens are OKLCH, in [web/src/styles.css](web/src/styles.css). Primitives feed role tokens, and components use only roles.
- Neutral: cool grey, hue 260. Page, window, raised, sunken, rule, soft text, text.
- Solid: near-black, for one main action in each view.
- State: orange for late, amber for waiting, blue for new, green for done. Each also has a word or a shape.
- Lime: the brand mark, the current time and the walk-through outline.
- Page hue: in light mode each page has two hues of its own (`data-page` sets `--h` and `--h2`). Its head, badges and bars are mixed from them.
- Dark: shiny black panels on black, with no tint. One accent for each page, only in its picture and its icons. The two day tiles keep their colour. The choice is Light, Dark or Auto, and it stays in the browser.

`scripts/contrast.ts` measures text against the real pixels behind it on 18 pages, in light and in dark.

## 3. Typography
Geist for everything, one family with weight for hierarchy. Doto, a dot-matrix face, only for the large numerals in dials. Smallest text is 12 px. Inputs are 16 px on phones so the page does not zoom. Changing numbers use equal-width digits.

## 4. Spacing & Grid
Twelve columns with a 14 px gap. Space inside a group is at most half the space between groups. Window radius 34, cards 28, tiles 18, fields 14: inner corners are always tighter than outer ones.

## 5. Layout & Composition
A narrow rail, a title line, then work. The student page has three panes: who is next, the conversation with the next step docked under it, and what we know. Only panes scroll, never the window. Under 1240 px the list folds away. Under 900 px panes become screens and the rail moves to the bottom.

## 6. Components
- **Head.** Each page opens with one number, one sentence and a picture drawn from its real figures: a path of dots, glasses that fill, lamps, a queue, a building whose windows light up, a hub, a chain of seals. No picture shows invented data.
- **Front door.** Welcome, sign-in, invitation, setup and the student chat stand in front of moving silk drawn by WebGL. It is drawn small and stretched, stops in a hidden tab, and stands still for people who ask for less movement.
- **Ring.** State of one student. Open means something is owed.
- **Dial.** 48 ticks, one number, one sentence.
- **Dock.** The next step, its reason, and words that are ready.
- **Brief line.** A fact, "Our guess" if inferred, and a link to its source.
- **Decision.** A title, a reason, the people, one button.
- **Tip.** What it does, and what happens next. Hover, focus or tap.

## 7. Motion & Interaction
Motion answers an action and stays under 300 ms. Buttons press to 0.96. The first tip waits, the next ones do not. Nothing moves for keyboard shortcuts. Movement is only added for people who have not asked for less of it.

## 8. Voice & Brand
Plain, short, calm. Buttons start with a verb. Errors say what to do. "Our guess", "simulated" and "not confirmed" are said out loud.

## 9. Anti-patterns
No charts without an action beside them. No small capitals above headings. No emoji. No color as the only signal. No placeholder as a label. No hidden automation.
