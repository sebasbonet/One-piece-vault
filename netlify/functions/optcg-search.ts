import { handleOptcgSearch } from '../../server/handlers.ts';

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const url = new URL(req.url);
  const rawQuery = url.searchParams.get('q') ?? '';
  const result = await handleOptcgSearch(rawQuery);
  return Response.json(result.body, { status: result.status });
}
