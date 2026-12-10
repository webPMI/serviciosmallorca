import { describe, expect, it } from "vitest";
import { escapeCsvCell } from "../../src/lib/csvExport";

describe("escapeCsvCell", () => {
  it.each(["=1+1", "+SUM(A1:A2)", "-1+2", "@SUM(A1:A2)", " \t=1+1"])(
    "neutralizes spreadsheet formulas starting with %s",
    (value) => {
      expect(escapeCsvCell(value)).toBe(`"'${value.replace(/"/g, '""')}"`);
    },
  );

  it("quotes and escapes regular CSV values without altering them", () => {
    expect(escapeCsvCell('Forn "Sa Plaça"; Inca')).toBe('"Forn ""Sa Plaça""; Inca"');
  });
});
