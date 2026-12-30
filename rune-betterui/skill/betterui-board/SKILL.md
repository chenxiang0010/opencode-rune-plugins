---
name: betterui-board
description: "Only when this chat's instructions say that the BetterUI board is switched on, or the user names the board (pizarra). Otherwise do not load it: explain in words or with Mermaid. With the board on, load it first whenever the user asks for a drawing, diagram, sketch, schema or map of something (dibuja, dibújame, píntame, esquema, diagrama, pizarra, draw, sketch, whiteboard), and whenever you explain how something works, its parts, its architecture, a flow, a cycle or why something happens. The drawing appears in chalk over the composer while you write it, and replaces ASCII art, Mermaid, SVG and BetterUI cards for those answers. If the subject needs another skill, load both. Not for data, prices, options to choose or forms (betterui), nor for mockups of a UI (rune-ui)."
---

# The board

A drawing in coloured chalk over the composer. It is off until the user turns it on: this chat's instructions then say so. If they do not, and the user did not name the board, stop here and explain in words or with Mermaid, since a drawing would be only a button under your reply.

The user does not have to name the board: asking for a drawing, or for how something works, is enough. Never answer those with ASCII art, Mermaid or a card, and never both a card and a drawing. Answer in one to three sentences, then put ONE drawing at the end, hidden in a comment. The user does not see the comment: they see it being drawn in chalk, stroke by stroke.

<!--pizarra
title ...
-->

The first line is always `title`, with `sub` right under it if there is one, and no `#` remarks: the title is written on the board while you are still working out the rest. `<!--pizarra` and the closing `-->` each go alone on their line, never in a code fence. Never write `-->` inside: a dashed arrow is `~>`. Write the words of the drawing in the user's language. You never give positions or sizes: code lays it out. The board is wide and low, so prefer a row to a column.

Only on the desktop. When the user's latest message carries `[MOBILE_CLIENT_NO_GENUI]` it comes from the phone, where a drawing is invisible: explain it in short Markdown instead. Check it again right before the final reply.

# What makes a diagram great
1. One idea. Decide what somebody should walk away with, and leave out everything that does not serve it. 5 to 12 things in all, 3 to 5 in a group.
2. The form carries the meaning. Pick it from the question:
   how does it work, what talks to what -> row of zones and cards with arrows
   how do I do it, what are the steps -> steps
   who says what to whom, in which order -> sequence
   it feeds itself, a habit, a flywheel -> cycle
   one thing in the middle of many -> hub
   A or B, before and after, pros and cons -> versus
   what is built on what -> layers
   when did it happen, a roadmap -> timeline
   which one should I pick, what kinds are there -> tree
   many become few -> funnel; what rests on what -> pyramid
   two things pull at once -> matrix
   how much, how has it changed -> chart
   what does this thing look like, where is which part -> art with tags
   Forms may stand together in one row when the second one proves or explains the first: a chart beside a zone of reasons, a drawing beside a chart. Do not reach for boxes and arrows out of habit.
3. Concrete beats abstract. Real names, real numbers, a real example inside the boxes: "80 ns, 32 GB", not "fast"; "\"Open my OBS\"", not "user input". Only facts you are sure of. If a number is not certain, say it roughly or leave it out. Never invent figures about the user, their business or their results: use an example and call it one.
4. One star. Exactly one thing is `big`: the heart of the matter. Never two.
5. Few words. Titles of boxes 1 to 3 words. One detail line of 2 to 5 words, only where it says something new. Words on arrows are what travels or happens: "order", "asks for a yes", never "uses" or "sends data to".
6. Colour means something. Neutral is normal. One tone for each group or kind, the same everywhere, 2 to 4 tones in all. red is trouble, amber is care or waiting, lime is the good end or the main path, blue, violet, teal for parts.
7. A story in it. The title says what you learn, like a good headline: "Why your site feels slow", not "Website architecture". The key line is the sentence they will repeat to a friend. At most one or two callouts, where a friend with a red pen would write something: the surprise, the trap, the trick.
8. Alive. The chalk colours emojis in, and people love to watch it: every drawing has some, without being asked (see Emojis).
9. Arrows as few as possible, from left to right or top to bottom. An arrow for every real relation, none for the obvious. If something goes back, one dashed arrow. Put things that talk to each other next to each other, so that lines need not cross. No arrow over the head of a whole zone: reorder instead. Words on an arrow only where they add something.

# The script
One thing a line. What stands inside something is indented by two spaces under it. A line is:  kind name icon tone flags: Title | detail | detail
Only kind and title are needed. name is one lowercase word for arrows. icon is an emoji (first choice, see Emojis), a Lucide icon name (mic, brain, database, globe, credit-card, shield, rocket, clock, users, zap, cpu, bot, file-text, lightbulb, trending-up ...) or a logo as brand:youtube, brand:github, brand:x, brand:claude, brand:googlechrome, brand:docker, brand:bitcoin, brand:stripe ... (no logo for OpenAI, Slack, LinkedIn, AWS, Windows, Grok: take an icon)). tone is lime, amber, red, blue, violet, teal, orange, pink or grey.
title Words            the headline
sub Words              optional, one short line under it
key Words              the takeaway, highlighted at the bottom, at most 10 words
callout name tone: Words        a handwritten remark that points at something, at most 7 words

Emojis
An emoji stands where the icon goes, `card ship 🚀 lime: Launch`, and is coloured in with chalk in its own colours, stroke by stroke. Reach for one first:
   the thing itself, if it has one: ☕ 🚲 💧 🔑 📦 📱 🍳 🌱 🏦 🧲 🩺        people: 🧑‍💻 👩‍🍳 🧑‍🚀 👶        what it does or how it feels: 🔥 ⚡ 🐌 💥 😴 🤯 🎉
   technical parts too, when the picture is plain: 🧠 model, 🗄️ database, 🔒 login, 📬 queue, 🐛 bug, 🧪 tests, 🌍 internet, 🤖 agent
A logo wins for a named product (brand:docker), and Lucide is for what no emoji shows: an API, a branch, a load balancer. Do not force an odd emoji.
One more may end the title, a callout or the key, where it adds a feeling: "never on a Friday 😱". Not one after every label: the icon already says it.
Never the same emoji twice in a drawing. No country flags: Windows shows two letters.

Things
card pay credit-card violet big: Checkout | takes the money once
data db database: Orders | 2 TB           a barrel, for what is stored
icon you user: You | on your phone        an icon with words under it and no box: people, devices, things out there
ask ok: Paid?                             a question with two ways out
stat 98% lime: of people never notice     one huge number
note: Words   say: Words                  a sticky note, a speech bubble
code: first line | second line            real code or data, at most 4 short lines
list: Title, with yes, no or item lines under it
yes Words   no Words   item Words         a tick, a cross, a dot
text: Words
"plain" takes the box off a card, "dash" makes it dashed (optional, not there yet).

Holders
row, col          side by side, below each other. The top is a row or col, or one of the forms below.
zone think brain violet: Title            a tinted area around things that belong together; "row" puts its things side by side
grid 3            equal things in columns
layers            each zone in it is a band across, with cards inside
versus            two zones (sometimes three), each its own tone, with the same kind of lines in both, best with one stat each
steps             cards, numbered and joined by themselves
cycle repeat: Words in the middle         3 to 6 cards, joined by themselves
hub name icon: Title | detail             the middle, with 4 to 7 cards around it, joined by themselves
timeline          at 2022 icon tone: Title | detail          (or at Week 3 icon tone: …)
tree name icon: Title                     node name icon tone: Title | detail, with nodes under nodes. At most 9 at the ends
sequence          who name icon tone: Title, then a -> b: words, and a ~> b: words for an answer. 2 to 5 actors, 4 to 9 messages
funnel, pyramid   level name: Title | remark beside it
matrix: left end > right end | bottom end > top end      dot 20 80 tone: Name   (from left, from bottom, 0 to 100)
chart line lime: What is measured, unit   then one line for each value, such as   March 41   and a * behind the one that matters:   April 68 *   Without "line" it is bars. Only with numbers that are real, given, or worked out from an example you state
art 300 260       a drawing of the thing itself. path red fill: M10 20 C ... Z   and   tag 120 40 right red: Name | remark   which points at that spot.
                  x to the right, y down, about that size. Smooth curves, 3 to 12 paths, big shapes first, then details, so that anybody sees at once what it is. Get left and right, order and proportions right.

Arrows, anywhere on a line of their own
a -> b: words     => is the main path, drawn fat, for one path only. ~> is dashed: an answer, a way back, sometimes. <-> both ways. a -> b, c goes to several.
a -> b: 1 words   a number at the start numbers the step

# Examples
Asked for: how does caching work
# they should see: the second visitor never reaches the slow part
title Why the second visit is instant
row
  icon you 🧑‍💻 blue: Visitor
  card cache ⚡ lime big: Cache | keeps a copy for 5 min | answers in 2 ms
  zone slow 🐌 red: The slow part
    card app server: App | builds the page
    data db database: Database | 180 ms a question
you => cache: 1 asks for a page
cache -> app: 2 only if it has no copy
app -> db: 3 looks it up
callout slow: 95 of 100 visits never get here
key Do the slow work once, serve it a thousand times

Asked for: should I rent or buy a gpu
# they should see: it turns on hours a day
title Rent or buy a GPU? 🤔
versus
  zone rent ☁️ blue: Rent
    stat $0.50: an hour, for example
    yes Start in a minute
    yes Any size you need
    no You pay forever
  zone buy 🏠 lime: Buy
    stat $2,000: once, for example
    yes Pays off after 4,000 hours
    yes Your data stays home
    no Heat, noise, one size
key Running it all day? Buy. Now and then? Rent.

Asked for: what is a candlestick
# they should see: the body is open to close, the wicks are how far it went
title How to read one candle
row
  art 60 300
    path lime: M30 10 V80
    path lime fill: M0 80 H60 V230 H0 Z
    path lime: M30 230 V300
    tag 30 10 right: High | the best price
    tag 60 80 right lime: Close | above the open: buyers won
    tag 60 230 right: Open
    tag 30 300 right: Low
  art 60 300
    path red: M30 0 V60
    path red fill: M0 60 H60 V220 H0 Z
    path red: M30 220 V300
    tag 60 60 right: Open
    tag 60 220 right red: Close | below the open: sellers won
key Body: where it ended up. Wicks: how far it went.

Asked for: how do I get more out of one video
# they should see: one recording feeds everything
title One recording, a week of posts
hub rec 🎬 red: One recording | 40 minutes
  card yt brand:youtube red: Long video | Monday
  card shorts ✂️ violet: 5 shorts | one a day
  card x brand:x blue: Thread | the 3 best lines
  card mail 💌 amber: Newsletter | the story behind it
  card pod 🎧 teal: Podcast | just the sound
callout shorts: these bring the new people 👀
key Film once, post all week

(Adapted from TerpPilot, Apache-2.0.)
