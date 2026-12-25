import assert from "node:assert/strict";
import { test } from "node:test";
import { readCells, readRequiredCells } from "../src/data/readFile.ts";
import { negativeColumns, parseData, parseWeights } from "../src/data/tables.ts";
import { planJobs, resultTitle } from "../src/dea/jobs.ts";
import { describeRestrictions, linkedRestrictionsNotice } from "../src/dea/restrictions.ts";
import { example, exampleWeights, file, radialInputCRS } from "./helpers.ts";

const parseText = (text: string) => parseData(readCells(new TextEncoder().encode(text), "data.txt", "Data")!, "data.txt");

test("An Excel file is read completely", () => {
  assert.equal(example.dmuNames.length, 48);
  assert.deepEqual(example.inputs.map(f => f.name), ["cost {I}", "staff {I}", "clients {I}"]);
  assert.deepEqual(example.x[0], [152.65, 129.95, 128.63]);
  assert.deepEqual(exampleWeights.wp, [[1, -1, 0], [0, 0, 0], [0, 0, 0]]);
  assert.deepEqual(exampleWeights.wq, [[0, 0], [1, -0.3], [-1, 3]]);
});

test("The old Excel format .xls gives the same data and weights restrictions", () => {
  const old = (name: "Data" | "Weights") => readCells(file("reference/example.xls"), "example.xls", name)!;
  const data = parseData(old("Data"), "example.xlsx");
  assert.deepEqual(data, example);
  assert.deepEqual(parseWeights(old("Weights"), "example.xlsx", data), exampleWeights);
});

test("Text files give the same data as the Excel file", () => {
  const data = parseData(readCells(file("../examples/example.txt"), "example.txt", "Data")!, "example.xlsx");
  assert.deepEqual(data, example);
  assert.deepEqual(parseWeights(readCells(file("../examples/weights.txt"), "weights.txt", "Weights")!, "example.xlsx", data), exampleWeights);
});

test("Text files may use a decimal comma and the Windows code page", () => {
  assert.deepEqual(parseText("D\ta {IN}\tb {O}\nA\t0,5\t1.5\n").x, [[0.5]]);
  const cells = readCells(Uint8Array.from([0x4d, 0xfc, 0x09, 0x31]), "a.txt", "Data")!;
  assert.deepEqual(cells, [["Mü", "1"]]);
});

test("Negative values are accepted, and their columns are known", () => {
  const data = parseText("D\ta {I}\tb {IN}\tc {O}\td {O}\nA\t1\t-2,5\t0\t1\nB\t1\t3\t0\t-4");
  assert.deepEqual([data.x, data.y], [[[1, -2.5], [1, 3]], [[0, 1], [0, -4]]]);
  assert.deepEqual(negativeColumns(data), ["b {IN}", "d {O}"]);
  assert.deepEqual(negativeColumns(example), []);
});

test("{IN} and {ON} mark non-discretionary factors", () => {
  const data = parseText("D\ta {IN}\tb {ON}\tc {O}\td {I}\nA\t1\t2\t3\t4");
  assert.deepEqual(data.inputs.map(f => f.discretionary), [false, true]);
  assert.deepEqual(data.outputs.map(f => f.discretionary), [false, true]);
  assert.deepEqual([data.x, data.y], [[[1, 4]], [[2, 3]]]);
});

test("Mistakes in a table are reported with their place", () => {
  const mistakes: [string, RegExp][] = [
    ["\n", /table is empty/],
    ["D;a {I};b {O}\nA;1;1", /only one column.*tabs/],
    ["D\ta {I}\tb {O}", /no DMUs/],
    ["D\ta {I}\nA\t1", /at least one input/],
    ["a {I}\tb {O}\n1\t1", /first column must contain names/],
    ["D\ta {NI}\tb {O}\nA\t1\t1", /"a \{NI\}" is not marked/],
    ["D\ta {I}\tb {O}\nA\t1\t1\t5", /Column 4 has no name in row 1/],
    ["D\ta {I}\tb {O}\n\nA\t\t1", /Row 3 \(A\), column "a \{I\}".*nothing/],
    ["D\ta {I}\tb {O}\nA\tx\t1", /found "x"/],
    ["D\ta {I}\tb {O}\nA\t1,234.5\t1", /found "1,234.5"/],
    ["D\ta {I}\tb {O}\n\t1e999\t1", /Row 2 \(no name\).*found "1e999"/],
  ];
  for (const [text, message] of mistakes) assert.throws(() => parseText(text), message, JSON.stringify(text));
});

test("Mistakes in weights restrictions are reported with their place", () => {
  const data = parseText("D\ta {I}\tb {O}\nA\t1\t1");
  const mistakes: [string, RegExp][] = [
    ["W\ta {I}\tb {O}", /no weights restrictions below/],
    ["W\ta {I}\tc {O}\nr\t1\t1", /no column "b \{O\}"/],
    ["W\ta {I}\tb {O}\tc {O}\nr\t1\t1\t1", /"c \{O\}".*not in the data/],
    ["W\ta {I}\tb {O}\ta {I}\nr\t1\t1\t5", /more than one column "a \{I\}"/],
    ["W\ta {I}\tb {O}\nr\t#DIV/0!\t1", /Row 2 \(r\), column "a \{I\}": "#DIV\/0!" is not a number/],
  ];
  for (const [text, message] of mistakes)
    assert.throws(() => parseWeights(text.split("\n").map(line => line.split("\t")), "w.txt", data), message, JSON.stringify(text));
});

test("Files that cannot be read are reported", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const excel = new Uint8Array(file("reference/example.xls"));
  const onlyData = new Uint8Array(file("reference/stray-cell.xlsx"));
  assert.throws(() => readCells(new Uint8Array(0), "a.xls", "Data"), /file is empty/);
  assert.throws(() => readCells(bytes("%PDF-1.4"), "a.xls", "Data"), /EMS reads Excel files/);
  assert.throws(() => readCells(onlyData.slice(0, 700), "a.xlsx", "Data"), /damaged or protected/);
  assert.throws(() => readCells(excel.slice(0, 12000), "a.xls", "Data"), /damaged or protected/);
  assert.throws(() => readCells(excel, "a.txt", "Data"), /not a text file/);
  assert.throws(() => readRequiredCells(onlyData, "a.xlsx", "Weights"), /no worksheet "Weights".*contains "Data"/);
});

test("A stray cell in the last row and column of the sheet does no harm", () => {
  const cells = readCells(new Uint8Array(file("reference/stray-cell.xlsx")), "stray-cell.xlsx", "Data")!;
  const data = parseData(cells, "stray-cell.xlsx");
  assert.deepEqual([data.dmuNames, data.x, data.y], [["A"], [[1]], [[2]]]);
});

test("Tables may start anywhere, and names of DMUs may be missing or repeated", () => {
  const data = parseText("\n\t\t\ta {I}\tb {O}\n\t\tA\t1\t2\n\t\t\t3\t4\n\t\tA\t5\t6");
  assert.deepEqual([data.dmuNames, data.x, data.y], [["A", "DMU 2", "A"], [[1], [3], [5]], [[2], [4], [6]]]);
  assert.deepEqual(parseText("\ta {I}\tb {O}\n\t1\t2").dmuNames, ["DMU 1"]);
});

test("Text files written by Excel as Unicode text can be read", () => {
  const utf16 = Buffer.from("\ufeffD\ta {I}\tb {O}\r\nMü\t1\t2", "utf16le");
  assert.deepEqual(parseData(readCells(utf16, "a.txt", "Data")!, "a.txt").dmuNames, ["Mü"]);
});

test("Window analysis and Malmquist plan their periods", () => {
  const window = planJobs({ mode: "window", periods: 3, width: 2 }, 6);
  assert.deepEqual(window.map(job => [job.label, job.evaluation, job.technology]), [
    ["Window0", [0, 1, 2, 3], [0, 1, 2, 3]],
    ["Window1", [2, 3, 4, 5], [2, 3, 4, 5]],
  ]);
  const malmquist = planJobs({ mode: "malmquist", periods: 3 }, 6);
  assert.deepEqual(malmquist.map(job => [job.label, job.evaluation, job.technology]), [
    ["Malmquist-E(0)-T(1)", [0, 1], [2, 3]],
    ["Malmquist-E(1)-T(2)", [2, 3], [4, 5]],
  ]);
  assert.throws(() => planJobs({ mode: "window", periods: 4, width: 1 }, 6), /multiple/);
  assert.throws(() => planJobs({ mode: "window", periods: 3, width: 4 }, 6), /window width/);
  assert.throws(() => planJobs({ mode: "malmquist", periods: NaN }, 6), /multiple/);
  assert.throws(() => planJobs({ mode: "malmquist", periods: 0 }, 6), /multiple/);
  assert.throws(() => planJobs({ mode: "malmquist", periods: 1 }, 6), /at least 2 periods/);
  assert.throws(() => planJobs({ mode: "manual", evaluation: [], technology: [1] }, 6), /at least one/);
});

test("Titles follow the manual", () => {
  const [job] = planJobs({ mode: "manual", evaluation: [0], technology: [0] }, 1);
  assert.equal(resultTitle(example, { ...radialInputCRS, restrictWeights: true }, exampleWeights, job), "example.xlsx CRS RAD IN WR-example");
});

test("The dialog says which restrictions are open", () => {
  assert.equal(describeRestrictions(null), "no restrictions opened");
  assert.equal(describeRestrictions(exampleWeights), "3 restrictions from example.xlsx");
  assert.equal(describeRestrictions({ ...exampleWeights, rowNames: ["1"] }), "1 restriction from example.xlsx");
});

test("A notice names restrictions that link inputs and outputs", () => {
  const data = parseText("D\ta {I}\tb {I}\tc {O}\nA\t1\t2\t3");
  const notice = (...rows: string[]) =>
    linkedRestrictionsNotice(parseWeights(["W\ta {I}\tb {I}\tc {O}", ...rows].map(row => row.split("\t")), "w.txt", data));
  assert.equal(linkedRestrictionsNotice(exampleWeights), "");
  assert.equal(notice("Inputs\t1\t-1\t0", "LinkA\t1\t0\t-1"),
    "The weights restrictions contain AR II type restrictions, which link inputs and outputs: LinkA. Efficiency scores may be misstated.");
  assert.match(notice(...[1, 2, 3, 4, 5].map(k => `L${k}\t1\t0\t-1`)), /: L1, L2, L3 and 2 more\. /);
});
