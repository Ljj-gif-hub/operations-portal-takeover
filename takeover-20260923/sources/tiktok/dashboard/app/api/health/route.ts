export function GET() {
  return Response.json({status:"ok",service:"operations-portal",mode:"validation",send_enabled:false,publish_enabled:false}, {headers:{"Cache-Control":"no-store"}});
}
