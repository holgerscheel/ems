// Reads the cells of Excel files and tab-separated text files.
import { read, utils, type WorkSheet } from "xlsx";
import type { Cells } from "./tables.ts";

export type SheetName = "Data" | "Weights";

/**
 * Returns the cells of a sheet, or null if an Excel file has no such sheet.
 * A text file has no sheets, its content is returned for either name.
 */
export function readCells(bytes: Uint8Array, fileName: string, sheetName: SheetName): Cells | null {
  if (bytes.length === 0) throw new Error("The file is empty.");
  if (isTextFile(fileName)) return decodeText(bytes).split(/\r\n|\r|\n/).map(line => line.split("\t"));
  const sheet = readExcel(bytes)[sheetName];
  return sheet ? cellsOf(sheet) : null;
}

/** Like readCells(), but reports a missing sheet as an error. */
export function readRequiredCells(bytes: Uint8Array, fileName: string, sheetName: SheetName): Cells {
  const cells = readCells(bytes, fileName, sheetName);
  if (cells) return cells;
  const found = Object.keys(readExcel(bytes)).map(name => `"${name}"`).join(", ");
  throw new Error(`There is no worksheet "${sheetName}". The file contains ${found || "no worksheets"}.`);
}

export const isTextFile = (fileName: string) => /\.txt$/i.test(fileName);

/** First bytes of .xlsx files, .xls files, very old .xls files and Excel files in XML format */
const EXCEL_FILES = [0x50, 0xd0, 0x09, 0x3c];

function readExcel(bytes: Uint8Array): Record<string, WorkSheet> {
  if (!EXCEL_FILES.includes(bytes[0]))
    throw new Error("EMS reads Excel files (.xls, .xlsx) and text files (.txt) with tabs between the columns.");
  try {
    return read(bytes, { type: "array" }).Sheets;
  } catch (error) {
    throw new Error(`The Excel file is damaged or protected (${(error as Error).message}).`);
  }
}

/**
 * Visits only the cells that exist. A single stray cell can stretch a sheet to millions of rows,
 * and going through all of them would freeze the page.
 */
function cellsOf(sheet: WorkSheet): Cells {
  const cells: Cells = [];
  for (const address of Object.keys(sheet)) {
    if (address.startsWith("!")) continue;
    const { r, c } = utils.decode_cell(address);
    const { t: type, v: value, w: text } = sheet[address];
    (cells[r] ??= [])[c] = type === "e" ? text ?? "an error" : value; // errors look like #DIV/0!
  }
  return cells;
}

/** Old text files often use the Windows code page. Excel writes "Unicode text" as UTF-16. */
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes.includes(0)) throw new Error("This is not a text file.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
