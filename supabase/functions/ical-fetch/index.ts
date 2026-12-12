// Airbnb iCal CORS proxy
// 클라이언트에서 직접 fetch가 막혀서 (CORS), 이 edge function이 우회.
// Authentication: 함수 설정의 "Verify JWT with legacy secret" 은 끈다.
//   (새 프로젝트는 ECC 서명 키라 legacy 검증을 켜면 로그인 사용자도 401)
//   대신 아래 requireUser() 로 Supabase Auth 에 사용자 토큰을 직접 확인한다.

async function requireUser(req: Request): Promise<boolean> {
  const auth = req.headers.get('Authorization') ?? '';
  const apikey = req.headers.get('apikey') ?? '';
  if (!auth.startsWith('Bearer ') || !apikey) return false;
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  if (!supabaseUrl) return false;
  const r = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: auth, apikey },
  });
  return r.ok;
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

function isAllowedHost(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const allowedExact = [
      'www.airbnb.com',
      'www.airbnb.co.kr',
      'www.wehome.me',
      'ycs.agoda.com',
      'www.vrbo.com',
      'admin.booking.com',
      'ical.booking.com',
    ];
    const allowedSuffix = [
      '.s3.ap-northeast-2.amazonaws.com', // 미스터멘션 등
      '.amazonaws.com',
    ];
    if (allowedExact.includes(u.host)) return true;
    if (allowedSuffix.some((s) => u.host.endsWith(s))) return true;
    return false;
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    if (!(await requireUser(req))) {
      return new Response(JSON.stringify({ error: 'unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json().catch(() => ({}));
    const url = (body as { url?: string }).url;

    if (!url || typeof url !== 'string') {
      return new Response(JSON.stringify({ error: 'url required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!isAllowedHost(url)) {
      return new Response(JSON.stringify({ error: 'host not allowed' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const r = await fetch(url, {
      headers: { 'User-Agent': 'airbnb-ledger/1.0' },
    });
    if (!r.ok) {
      return new Response(
        JSON.stringify({ error: `upstream ${r.status}` }),
        {
          status: 502,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }
    const text = await r.text();
    return new Response(JSON.stringify({ ics: text }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : 'unknown' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
