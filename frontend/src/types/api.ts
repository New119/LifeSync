// FastAPI OpenAPI: MeResponse / ErrorResponse. 所有者・監査値は入力型に含めない。
export interface MeResponse {
  id: string
  display_name: string
  timezone: string
  currency: string
}

export interface ErrorResponse {
  error: {
    code: string
    message: string
    fields: { path: string; message: string }[]
    request_id: string
  }
}
