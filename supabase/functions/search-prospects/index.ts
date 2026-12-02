
/**
 * CIRANDAÊ CRM — Pesquisa de estabelecimentos via Google Places (New).
 * Sem cache, sem gravação de conteúdo do Google no CRM e sem chave no navegador.
 * Para habilitar, configure GOOGLE_PLACES_API_KEY nos segredos deste projeto Supabase.
 */
const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
const googleKey = Deno.env.get('GOOGLE_PLACES_API_KEY') || '';
const corsHeaders = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Access-Control-Max-Age':'7200',
  'Cache-Control':'no-store',
  'Content-Type':'application/json; charset=utf-8',
  'Vary':'Origin'
};
const categories = {
  hoteis:'hotéis',fazenda:'hotéis fazenda',resorts:'resorts',
  pousadas:'pousadas',quiosques:'quiosques à beira-mar',
  beach:'beach clubs',escolas:'escolas particulares',
  condominios:'condomínios residenciais',
  restaurantes:'restaurantes',eventos:'espaços para eventos',
  outros:'estabelecimentos'
};
const lastSearch = new Map();
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:corsHeaders});}
function validUrl(value){
  try{const u=new URL(String(value||''));return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}
}
Deno.serve(async request=>{
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:corsHeaders});
  if(request.method!=='POST')return response({error:'Método não permitido.'},405);
  const authHeader=request.headers.get('authorization')||'';
  if(!authHeader.startsWith('Bearer ')||authHeader.length<40)return response({error:'Entre no CRM para usar a pesquisa.'},401);
  if(!supabaseUrl||!anonKey)return response({error:'Conexão Supabase indisponível.'},503);
  try{
    const headers={Authorization:authHeader,apikey:anonKey};
    const authResponse=await fetch(supabaseUrl+'/auth/v1/user',{headers,signal:AbortSignal.timeout(8000)});
    if(!authResponse.ok)return response({error:'Sessão inválida. Entre novamente.'},401);
    const user=await authResponse.json();
    if(!user?.id)return response({error:'Conta não identificada.'},401);
    const profileResponse=await fetch(supabaseUrl+'/rest/v1/users?select=id,is_active&auth_user_id=eq.'+encodeURIComponent(user.id)+'&limit=1',{headers,signal:AbortSignal.timeout(8000)});
    if(!profileResponse.ok)return response({error:'Não foi possível verificar seu perfil.'},403);
    const [profile]=await profileResponse.json();
    if(!profile?.is_active)return response({error:'Perfil sem acesso ao CRM.'},403);
    const body=await request.json().catch(()=>null);
    if(!body||typeof body!=='object'||Array.isArray(body))return response({error:'Informe os critérios de pesquisa.'},400);
    const category=String(body.category||'').trim();
    const city=String(body.city||'').trim().replace(/\s+/g,' ');
    const keyword=String(body.keyword||'').trim().replace(/\s+/g,' ');
    if(!Object.hasOwn(categories,category)||city.length<3||city.length>110||keyword.length>90)return response({error:'Escolha a categoria e informe uma cidade válida.'},400);
    if(!googleKey)return response({error:'Pesquisa externa ainda não conectada. O administrador precisa configurar uma chave da Google Places API (New) nos segredos do Supabase.',code:'provider_not_configured'},503);
    // Restringe chamadas repetidas que podem gerar cobrança; sem autocomplete.
    const now=Date.now();
    if(lastSearch.size>300){for(const [id,at] of lastSearch){if(now-at>120000)lastSearch.delete(id);}}
    if(now-(lastSearch.get(user.id)||0)<12000)return response({error:'Aguarde alguns segundos antes de uma nova pesquisa.'},429);
    lastSearch.set(user.id,now);
    const query=[categories[category],keyword,city,'Brasil'].filter(Boolean).join(' ');
    const googleResponse=await fetch('https://places.googleapis.com/v1/places:searchText',{
      method:'POST',
      headers:{
        'Content-Type':'application/json',
        'X-Goog-Api-Key':googleKey,
        'X-Goog-FieldMask':'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.googleMapsUri'
      },
      body:JSON.stringify({textQuery:query,languageCode:'pt-BR',regionCode:'BR',pageSize:15}),
      signal:AbortSignal.timeout(22000)
    });
    if(!googleResponse.ok){
      console.error('[CIRANDAÊ search-prospects] Google status',googleResponse.status);
      return response({error:googleResponse.status===429?'O limite do provedor foi atingido. Tente novamente mais tarde.':'Não foi possível concluir a pesquisa externa. Verifique a configuração da API e o faturamento.'},502);
    }
    const found=await googleResponse.json();
    const places=(Array.isArray(found.places)?found.places:[]).slice(0,15).map(item=>({
      id:String(item.id||''),
      name:String(item.displayName?.text||'').slice(0,200),
      address:String(item.formattedAddress||'').slice(0,300),
      phone:String(item.nationalPhoneNumber||item.internationalPhoneNumber||'').slice(0,80)||null,
      website:validUrl(item.websiteUri),
      maps:validUrl(item.googleMapsUri),
      email:null,
      provider:'Google Maps'
    })).filter(x=>x.id&&x.name);
    return response({results:places,total:places.length,source:'Google Maps',message:'Os dados são exibidos somente nesta pesquisa, sem armazenamento automático. E-mails não são fornecidos pela API Places.'});
  }catch(error){
    console.error('[CIRANDAÊ search-prospects] request failed',String(error?.message||error));
    return response({error:'Falha na consulta. Confira sua conexão e tente novamente.'},502);
  }
});
