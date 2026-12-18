// Wording as tuned in Smart Jelly, word for word. Plain text: nothing is
// substituted in it except where a function says so.

/// For a voice host: did the assistant already give the explanation
/// before handing it over? Then it is drawn without being said twice.
export const TALK_ANSWERED_SYSTEM = `A voice assistant was asked a question and handed it to a tool that explains it on the person's screen in its own words. You get the question and what the assistant said aloud BEFORE handing it over. Did the assistant already give the explanation itself, the substance of the answer, so that the person would hear the same explanation twice? A greeting, an acknowledgement, saying it is on its way or a one-line teaser is NOT an answer. Reply with JSON only: {"answered": true} or {"answered": false}.`;
