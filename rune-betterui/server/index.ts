import { Plugin } from "@opencode/plugin"
import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const SKILL_DIRS = ["betterui", "betterui-board"]

/** The name and description in a SKILL.md front matter. */
function frontMatter(text: string): { name?: string; description?: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text.replace(/^\uFEFF/, ""))
  if (!m) return {}
  const fields: Record<string, string> = {}
  for (const line of m[1].split(/\r?\n/)) {
    const at = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (!at) continue
    let value = at[2].trim()
    if (value.startsWith('"')) { try { value = JSON.parse(value) } catch { value = value.slice(1, -1) } }
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/''/g, "'")
    fields[at[1]] = value
  }
  return { name: fields.name, description: fields.description }
}

/** Skills shipped in ../skill/; none when only server/ was copied (zip install). */
export function packagedSkills(moduleUrl: string | URL = import.meta.url) {
  const base = new URL("../skill/", moduleUrl)
  const out: { id: string; name: string; description: string; path: string; content: string }[] = []
  for (const dir of SKILL_DIRS) {
    const file = fileURLToPath(new URL(dir + "/SKILL.md", base))
    if (!existsSync(file)) continue
    const content = readFileSync(file, "utf8")
    const meta = frontMatter(content)
    if (!meta.name || !meta.description) continue
    out.push({ id: meta.name, name: meta.name, description: meta.description, path: file, content })
  }
  return out
}

/** Adds only skills the user does not already have with the same id. */
export function registerSkills(editor: any, moduleUrl: string | URL = import.meta.url) {
  for (const skill of packagedSkills(moduleUrl)) if (!editor.get(skill.id)) editor.add(skill)
}

// BetterUI's server half. Two things, both written beside the messages of one request and never stored in the chat:
//  - reactions: the window half keeps the rules and the user's percentages in the chat's instructions; this half throws
//    the dice for each short message and leaves the outcome in a few words. The model never counts.
//  - the phone: the mobile app shows only Markdown, so a message from there says that a card would be lost.
const KEY = "betterui-reactions"
const TAG = "[BetterUI reaction]"
const PHONE = "[MOBILE_CLIENT_NO_GENUI]"
const LONGEST = 160

export const PHONE_RULE =
  `${PHONE} This message comes from the phone app, which shows only Markdown: a \`\`\`ui, \`\`\`reaction or \`\`\`meme fence, <!--betterui --> or <!--pizarra --> ` +
  "would be lost with everything in it. Put the data itself in short Markdown, whatever a skill or an earlier reply did."
// After many tool calls the rule is far behind and a loaded skill wins, so while the turn goes on this is read last.
export const PHONE_REMINDER = `${PHONE} Reminder, not a new request: the user is on the phone. Keep working; write the reply in Markdown, with no card, drawing or reaction fence.`

/** 0 to 99, always the same for the same text: one message keeps its outcome through every step and later turn. */
export const dice = (seed: string): number => roll(seed) % 100

function roll(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

export function settings(value: unknown): { emoji: number; animation: number } | undefined {
  const m = /emoji (\d{1,3})%, animation (\d{1,3})%/.exec(typeof value === "string" ? value : JSON.stringify(value ?? ""))
  return m ? { emoji: Number(m[1]), animation: Number(m[2]) } : undefined
}

/** What the user typed when it can be a closing or a joke: short, no question, nothing attached. */
export function closing(content: any[]): string | undefined {
  if (content.some((part) => part?.type !== "text")) return
  const text = String(content[0]?.text ?? "").trim()
  if (!text || text.length > LONGEST || /[?¿`]|https?:/.test(text) || text.startsWith("/")) return
  return text
}

/** The outcome for one message. What each word means is in the chat's instructions, once (`brief` in reactions.js). */
export function line(feeling: boolean, plain: boolean, phone: boolean, number = 0): string {
  const won = phone ? "emoji" : `block #${number}`
  return `${TAG} feeling: ${feeling ? won : "words"}; plain: ${plain ? won : "words"}`
}

const onPhone = (metadata: any): boolean => {
  const url = metadata?.notification?.callbackURL
  return typeof url === "string" && url.length > 0
}
const isUser = (message: any): boolean => message?.role === "user" && Array.isArray(message.content)
const says = (message: any, tag: string): boolean => message.content.some((part: any) => part?.type === "text" && String(part.text).startsWith(tag))
const beside = (message: any, text: string) =>
  Object.assign(Object.create(Object.getPrototypeOf(message)), message, { content: [...message.content, { type: "text", text }] })

/** Every message that qualifies gets its mark, older ones too, so the start of the conversation never changes. */
export function annotate(sessionID: string, messages: any[], set: { emoji: number; animation: number }) {
  const seen = new Map<string, number>()
  // Nothing can be closing before anybody has answered: what opens a chat always gets words.
  const opened = messages.findIndex((message) => message?.role === "assistant")
  messages.forEach((message, i) => {
    if (opened < 0 || i < opened || !isUser(message) || says(message, TAG)) return
    const text = closing(message.content.filter((part: any) => !(part?.type === "text" && /^\[(MOBILE|DESKTOP)_CLIENT/.test(part.text))))
    if (!text) return
    const nth = (seen.get(text) ?? 0) + 1
    seen.set(text, nth)
    const seed = `${sessionID}|${text}|${nth}|`
    const phone = onPhone(message.metadata) || says(message, PHONE)
    messages[i] = beside(message, line(dice(seed + "animation") < set.animation, dice(seed + "emoji") < set.emoji, phone, roll(seed + "number") % 1000))
  })
}

/** The phone's rule on each message known to have come from a phone, and the reminder at the end of a long turn.
 *  `origin` remembers what each user message first turned out to be (`true` phone, `false` desktop), so an older
 *  message never changes between turns, even in a subagent chat where only the latest one carries the origin.
 *  `latest`: the last user message came from a phone. */
export function markPhone(messages: any[], latest: boolean, origin = new Map<string, boolean>()) {
  const last = messages.findLastIndex(isUser)
  messages.forEach((message, i) => {
    if (!isUser(message)) return
    const key = messageKey(message, i)
    if (!origin.has(key)) {
      if (onPhone(message.metadata) || says(message, PHONE)) origin.set(key, true)
      else if (i === last) origin.set(key, !!latest)
      else return
    }
    if (origin.get(key) && !says(message, PHONE)) messages[i] = beside(message, PHONE_RULE)
  })
  if (!latest || last < 0 || messages.at(-1)?.role !== "tool") return
  const user = messages[last]
  const copy = Object.assign(Object.create(Object.getPrototypeOf(user)), user, { content: [{ type: "text", text: PHONE_REMINDER }] })
  delete copy.id
  delete copy.metadata
  messages.push(copy)
}

/** A message's stable name: its id when it has one, else its first words and place. */
function messageKey(message: any, index: number): string {
  const id = message.id ?? message.info?.id ?? message.messageID
  if (id) return String(id)
  const own = (part: any) => part === PHONE_RULE || part === PHONE_REMINDER || String(part).startsWith(TAG)
  const texts = message.content.filter((part: any) => part?.type === "text" && !own(part.text)).map((part: any) => part.text).join("\n")
  return `${index}|${onPhone(message.metadata) ? "p" : ""}|${texts.slice(0, 160)}`
}

export default Plugin.define({
  id: KEY,
  async setup(ctx) {
    await ctx.skill.transform((editor) => registerSkills(editor))
    const api = ctx.session as any
    // Where the chat's latest message came from. A subagent answers whoever asked its parent.
    const originBySession = new Map<string, Map<string, boolean>>()
    async function fromPhone(sessionID: string): Promise<boolean> {
      let id: string | undefined = sessionID
      for (let depth = 0; id && depth < 8; depth++) {
        const session: any = await api.get({ sessionID: id })
        if (session?.parentID) {
          id = String(session.parentID)
          continue
        }
        const got: any = await api.context({ sessionID: id })
        const list: any[] = Array.isArray(got) ? got : (got?.data ?? [])
        return onPhone(list.findLast((message) => message?.type === "user")?.metadata)
      }
      return false
    }
    await ctx.session.hook("context", async (input) => {
      const messages = input.messages as unknown as any[]
      const sessionID = String(input.sessionID)
      try {
        const last = messages.findLast(isUser)
        let origins = originBySession.get(sessionID)
        if (!origins) { origins = new Map<string, boolean>(); originBySession.set(sessionID, origins); if (originBySession.size > 200) originBySession.delete(originBySession.keys().next().value!) }
        markPhone(messages, onPhone(last?.metadata) || (await fromPhone(sessionID).catch(() => false)), origins)
      } catch {
        // not known: the desktop's rules stand
      }
      try {
        const got: any = await api.instructions.entry.list({ sessionID: input.sessionID })
        const list: any[] = Array.isArray(got) ? got : (got?.data ?? got?.entries ?? [])
        const set = settings(list.find((entry) => entry?.key === KEY)?.value)
        if (set) annotate(sessionID, messages, set)
      } catch {
        // without its mark a message is answered as always
      }
    })
  },
})
