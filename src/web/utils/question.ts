// Whether what is typed into search (⌘K) is a question for 问 AI rather than words to look for: a question mark, a
// Chinese question word (or 吗 / 呢 at its end), or an English sentence that begins as a question does.

const CHINESE = /什么|为什么|为何|怎么|怎样|如何|哪|是否|能否|可否|多少|区别|是不是|有没有|能不能|会不会|要不要|对不对|意思|含义|原理/;
/** Asking for something at the start: 解释一下…, 总结… (in the middle they are as often words of a title). */
const CHINESE_START = /^(?:请|帮我)?(?:解释|讲讲|讲一下|说说|介绍|总结|比较|对比|举例|举个例子|推导|证明)/;
const CHINESE_END = /[吗呢嘛][\s。.!！]*$/;
/** Words that make a question of what follows them. */
const ASKING = /^(?:what|what's|whats|why|how|how's|when|where|which|who|whom|whose|explain|describe|compare|summari[sz]e|define|tell me|give me|list|show me)\b/i;
/** Words that make one only of a sentence. */
const AUXILIARY = /^(?:is|are|was|were|do|does|did|can|could|should|would|will|shall|may|might|has|have|had|isn't|aren't|doesn't|don't|can't)\b/i;

export function isQuestion(typed: string): boolean {
  const text = typed.trim();
  if (text.length < 2) return false;
  if (/[?？]\s*$/.test(text)) return /[\p{L}\p{N}]/u.test(text);
  if (CHINESE.test(text) || CHINESE_START.test(text) || (CHINESE_END.test(text) && text.replace(CHINESE_END, '').trim().length > 0)) return true;
  const words = text.split(/\s+/).length;
  return (ASKING.test(text) && words >= 2) || (AUXILIARY.test(text) && words >= 3);
}
