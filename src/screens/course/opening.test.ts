import { describe, expect, it } from "vitest";
import { lockText, openingTime } from "./opening";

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

  it("does not promise a time that this computer's clock has already passed", () => {
    expect(lockText({ opens_at: at(2027, 0, 4, 9), waiting_for: [] }, now)).toBe(
      "Opens once KGPractica has checked the date online.",
    );
  });
});
