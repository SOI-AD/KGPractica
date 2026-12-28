import { describe, expect, it } from "vitest";
import { lockText, nextOpeningCheck, openingTime } from "./opening";

const now = new Date(2027, 0, 4, 20, 0);
const at = (...d: [number, number, number, number]) => new Date(...d).toISOString();

describe("opening times", () => {
  it("names today and tomorrow by calendar day, not by hours", () => {
    expect(openingTime(at(2027, 0, 4, 21), now)).toMatch(/^today at 9:00/);
    expect(openingTime(at(2027, 0, 5, 9), now)).toMatch(/^tomorrow at 9:00/);
    expect(openingTime(at(2027, 0, 6, 9), now)).toMatch(/6.* at 9:00/);
    expect(openingTime(at(2028, 0, 6, 9), now)).toContain("2028");
  });

  it("says what else is needed", () => {
    expect(lockText({ opens_at: null, waiting_for: ["Loops"] })).toBe(
      "Opens when you complete: Loops.",
    );
    expect(lockText({ opens_at: at(2027, 0, 5, 9), waiting_for: ["Loops"] }, now)).toMatch(
      /^Opens tomorrow at .*, if you have completed: Loops\.$/,
    );
  });

  it("asks again at the next opening, and at least every minute", () => {
    const t = now.getTime();
    const opens = (ms: number) => ({ opens_at: new Date(t + ms).toISOString() });
    expect(nextOpeningCheck(undefined, t)).toBe(false);
    expect(nextOpeningCheck([{ opens_at: null }], t)).toBe(false);
    expect(nextOpeningCheck([opens(86_400_000), opens(10_000)], t)).toBe(10_500);
    expect(nextOpeningCheck([opens(86_400_000)], t)).toBe(60_000);
    expect(nextOpeningCheck([opens(-5_000)], t)).toBe(1_000);
  });
});
