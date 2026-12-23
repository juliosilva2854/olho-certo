export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export const badRequest = (msg: string, details?: unknown) =>
  new ApiError(400, "bad_request", msg, details);
export const unauthorized = (msg = "Não autenticado") =>
  new ApiError(401, "unauthorized", msg);
export const forbidden = (msg = "Sem permissão para esta ação") =>
  new ApiError(403, "forbidden", msg);
export const notFound = (msg = "Não encontrado") =>
  new ApiError(404, "not_found", msg);
export const conflict = (msg: string, details?: unknown) =>
  new ApiError(409, "conflict", msg, details);
