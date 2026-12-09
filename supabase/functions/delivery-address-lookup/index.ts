import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { ...cors, 'Cache-Control': 'no-store' }
});

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return json({},405);
  const apiKey = Deno.env.get('GEOAPIFY_API_KEY');
  if (Deno.env.get('AQUABEST_ADDRESS_LOOKUP_ENABLED') !== 'true' || !apiKey) return json({},503);
  const token = request.headers.get('Authorization');
  if (!token) return json({},401);
  const client = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{
    global:{headers:{ Authorization:token }}
  });
  if (!(await client.auth.getUser()).data.user) return json({},401);
  try {
    const {text, latitude, longitude} = await request.json();
    const forward = typeof text==='string';
    const query = forward ? text.trim() : '';
    if (forward ? query.length<4 || query.length>180 :
        !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      return json({},400);
    }
    const {data:allowed,error:limitError}=await client.rpc('reserve_address_lookup');
    if (limitError || allowed!==true) return json({},429);
    const url=new URL(forward?'https://api.geoapify.com/v1/geocode/search':'https://api.geoapify.com/v1/geocode/reverse');
    const params={format:'json',limit:forward?'5':'3',apiKey,
      ...(forward?{text:query,filter:'countrycode:ph',bias:'proximity:121.0598,14.7327'}:{lat:String(latitude),lon:String(longitude)})};
    url.search=new URLSearchParams(params).toString();
    const response=await fetch(url,{signal:AbortSignal.timeout(4500)});
    if (!response.ok) return json({},502);
    const payload=await response.json();
    const results=Array.isArray(payload.results) ? payload.results : [];
    const candidates=results.filter((row: Record<string, unknown>) =>
      row.country_code==='ph' && Number.isFinite(row.lat) && Number.isFinite(row.lon)
      && typeof row.formatted==='string'
    ).slice(0,5).map((row:Record<string,unknown>)=>({
      latitude:row.lat,longitude:row.lon,label:row.formatted,
      street: [row.housenumber, row.street].filter(Boolean).join(' '),
      barangay: row.suburb || row.district || row.neighbourhood || '', city: row.city || row.municipality || '',
      resultType: row.result_type || ''
    }));
    return json({candidates});
  } catch {
    return json({},502);
  }
});
