import type { CaptionGroup, CaptionStyle, Word } from "./types";
import { graphemeLength } from "./script";

/** Function words in English and Roman/Devanagari Hindi that should never become hero keywords. */
const STOP = new Set(
  (
    "that's what's there's here's it's i'm i've i'll don't can't won't isn't we're you're they're let's gonna wanna kinda " +
    "a an the and or but if so of to in on at by for with from as is am are was were be been being it its it's this that these those " +
    "i me my we us our you your he him his she her they them their what which who whom whose when where why how not no yes " +
    "do does did done have has had will would can could should shall may might must just very really also then than there here " +
    "about into over under again more most some any all each other such only own same too out up down off now ok okay like " +
    "hai hain ho hoon hu hun tha thi the thhe hai? ke ka ki ko se me mein main mai mujhe mera meri mere tum tu tera teri aap " +
    "aur ya par pe bhi to toh hi na nahi nahin kya kyun kyon kaise jo ye yeh woh wo vo is us isko usko inko unko hum humko hamara " +
    "raha rahe rahi kar karo karna kiya ek bas abhi phir fir jab tab sab kuch koi apna apne apni wala wali wale le de lo do diya " +
    "है हैं हो हूँ था थी थे के का की को से में मैं मुझे मेरा मेरी तुम आप और या पर भी तो ही ना नहीं क्या क्यों कैसे जो ये यह वो वह हम रहा रहे रही कर किया एक बस अभी फिर जब सब कुछ कोई"
  ).split(/\s+/),
);

const clean = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\p{M}']/gu, "");

/** How strongly a word reads as the keyword of its caption. 0 = never. */
export function keywordScore(w: Word): number {
  const c = clean(w.text);
  if (!c || STOP.has(c)) return 0;
  const len = graphemeLength(c);
  if (/^\p{N}+$/u.test(c)) return 6 + len; // numbers ("15", "2024") are punchy
  if (len < 3) return 0;
  let s = Math.min(len, 10);
  if (/[!?]$/.test(w.text)) s += 2;
  if (/^\p{Lu}/u.test(w.text.trim())) s += 1;
  return s;
}

/**
 * Deterministically pick hero words: per caption, the top-scoring keywords, on an evenly spread
 * subset of captions (golden-ratio sequence) so heroes feel regular but not on every line.
 * A word's explicit `emphasis` always wins (true = hero, false = never).
 */
export function heroIds(words: Word[], groups: CaptionGroup[], style: CaptionStyle): Set<string> {
  const out = new Set<string>();
  const hero = style.hero;
  const byId = new Map(words.map((w) => [w.id, w]));
  for (let gi = 0; gi < groups.length; gi++) {
    const ws = groups[gi]!.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
    for (const w of ws) if (w.emphasis) out.add(w.id);
    if (!hero || hero.auto === "off") continue;
    if (ws.some((w) => w.emphasis)) continue; // user already chose for this caption
    const pick = ((gi + 1) * 0.6180339887) % 1 < hero.rate;
    if (!pick) continue;
    const ranked = ws
      .filter((w) => w.emphasis !== false)
      .map((w) => ({ w, s: keywordScore(w) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, Math.max(1, hero.perCaption));
    for (const r of ranked) out.add(r.w.id);
  }
  return out;
}

/** Is this word rendered as a hero / emphasised word? */
export function isHero(w: Word, heroes: Set<string>): boolean {
  return heroes.has(w.id);
}

// ---------------- auto emoji ----------------

const EMOJI: Array<[RegExp, string]> = [
  [/^(love|loved|loving|pyaar|pyar|ishq|प्यार)$/, "❤️"],
  [/^(happy|khush|khushi|smile|खुश)$/, "😊"],
  [/^(laugh|funny|lol|haha|hasna|mazak|मज़ाक)$/, "😂"],
  [/^(sad|dukh|udaas|cry|rona|दुख)$/, "😢"],
  [/^(angry|gussa|गुस्सा)$/, "😡"],
  [/^(wow|amazing|awesome|incredible|zabardast|kamaal|kamal|mast|शानदार|कमाल)$/, "🤩"],
  [/^(fire|lit|hot|aag|आग)$/, "🔥"],
  [/^(money|paisa|paise|cash|rupees|rupee|dollar|dollars|salary|income|पैसा|पैसे)$/, "💰"],
  [/^(food|khana|khaana|eat|eating|khao|khaya|meal|dinner|lunch|breakfast|nashta|खाना)$/, "🍽️"],
  [/^(jalebi|mithai|sweet|sweets|dessert|मिठाई|जलेबी)$/, "🍮"],
  [/^(chai|tea|चाय)$/, "☕"],
  [/^(coffee)$/, "☕"],
  [/^(pizza)$/, "🍕"],
  [/^(cake|birthday)$/, "🎂"],
  [/^(party|celebrate|celebration|jashn)$/, "🎉"],
  [/^(home|ghar|house|घर)$/, "🏠"],
  [/^(car|gaadi|gadi|drive|driving)$/, "🚗"],
  [/^(travel|trip|journey|safar|flight|plane|सफ़र)$/, "✈️"],
  [/^(india|bharat|hindustan|भारत)$/, "🇮🇳"],
  [/^(independence|azadi|aazadi|freedom|आज़ादी)$/, "🇮🇳"],
  [/^(ireland)$/, "🇮🇪"],
  [/^(time|samay|waqt|time?)$/, "⏰"],
  [/^(idea|soch|socho|think|thinking)$/, "💡"],
  [/^(work|job|kaam|office|naukri|काम)$/, "💼"],
  [/^(study|padhai|exam|exams|school|college|university)$/, "📚"],
  [/^(phone|mobile|call)$/, "📱"],
  [/^(camera|video|videos|shoot|reel|reels)$/, "🎥"],
  [/^(music|song|gaana|gana|गाना)$/, "🎵"],
  [/^(gym|workout|fitness|exercise|strong)$/, "💪"],
  [/^(win|won|jeet|success|kamyab|winner)$/, "🏆"],
  [/^(rocket|growth|grow|launch)$/, "🚀"],
  [/^(heart|dil|दिल)$/, "💖"],
  [/^(friend|friends|dost|dosto|yaar|yaaro|दोस्त)$/, "🤝"],
  [/^(family|parivaar|parivar|mummy|papa|mom|dad|maa)$/, "👨‍👩‍👧"],
  [/^(wife|husband|biwi|patni|pati)$/, "💑"],
  [/^(baby|bacha|bachcha)$/, "👶"],
  [/^(dog|doggo|kutta)$/, "🐶"],
  [/^(rain|baarish|barish|बारिश)$/, "🌧️"],
  [/^(sun|sunny|dhoop|summer|garmi)$/, "☀️"],
  [/^(cold|winter|sardi|thand|snow)$/, "❄️"],
  [/^(night|raat|रात)$/, "🌙"],
  [/^(beautiful|sundar|khoobsurat|khubsurat|pretty|सुंदर)$/, "✨"],
  [/^(secret|raaz)$/, "🤫"],
  [/^(question|sawaal|sawal|why)$/, "❓"],
  [/^(warning|careful|dhyan|danger)$/, "⚠️"],
  [/^(true|sach|truth|सच)$/, "💯"],
  [/^(god|bhagwan|prayer|pooja|puja|havan|mandir|भगवान)$/, "🙏"],
];

export function emojiFor(text: string): string | undefined {
  const c = clean(text);
  if (!c) return undefined;
  for (const [re, e] of EMOJI) if (re.test(c)) return e;
  return undefined;
}

/** Suggest at most one emoji per caption, on its best-matching word. Returns wordId -> emoji. */
export function suggestEmojis(words: Word[], groups: CaptionGroup[]): Map<string, string> {
  const byId = new Map(words.map((w) => [w.id, w]));
  const out = new Map<string, string>();
  for (const g of groups) {
    for (const id of g.wordIds) {
      const w = byId.get(id);
      const e = w && emojiFor(w.text);
      if (e) {
        out.set(id, e);
        break;
      }
    }
  }
  return out;
}
