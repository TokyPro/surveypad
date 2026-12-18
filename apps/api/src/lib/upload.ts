import type { FastifyRequest } from "fastify";
import { badRequest } from "./errors.js";
import { readBook, type Book } from "./xlsx.js";

/** The Excel (or, where accepted, CSV) file of a request. The size is limited to 15 MB for every upload. */
export async function uploadedFile(req: FastifyRequest, { csv = false } = {}): Promise<{ data: Buffer; name: string }> {
  const file = await req.file();
  if (!file) throw badRequest("no_file", "Choose an Excel workbook");
  const name = file.filename.replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "workbook.xlsx";
  if (!/\.(xlsx|xlsm)$/i.test(name) && !(csv && /\.csv$/i.test(name)))
    throw badRequest("not_a_workbook", csv ? `${name} isn't an Excel (.xlsx) or CSV file. Open it in Excel and save it as .xlsx.` : `${name} isn't an .xlsx file. Open it in Excel and save it as .xlsx.`);
  return { data: await file.toBuffer(), name };
}
export async function uploadedBook(req: FastifyRequest, options?: { csv?: boolean }): Promise<{ book: Book; name: string }> {
  const { data, name } = await uploadedFile(req, options);
  return { book: await readBook(data, name), name };
}
