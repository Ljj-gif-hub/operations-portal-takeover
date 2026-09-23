export function GET() {
  return Response.json({status:"ok",service:"agent-skill-manager"}, {headers:{"Cache-Control":"no-store"}});
}
