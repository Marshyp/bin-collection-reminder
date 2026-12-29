import {X509Certificate, verify as verifySignature} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {Certificate, CertificateChainValidationEngine, CryptoEngine} from 'pkijs';
import roots from './trust-store.generated.json' with {type:'json'};

const MAX_BODY=64*1024, MAX_CHAIN=48*1024, TTL=15*60*1000;
const SAN='echo-api.amazon.com';
const TOLERANCE=150000;
export class AuthError extends Error {}
function reject(){throw new AuthError('Invalid Alexa request');}

// Amazon's fixed certificate location. Normalize dot segments (URL parser)
// and duplicate path slashes. Never follow redirects or accept credentials,
// encoded path segments, queries or arbitrary hosts.
export function certificateUrl(value){
  if(typeof value!=='string'||value.length>2048||!/^https:\/\//i.test(value))reject();
  let url;
  try {url=new URL(value);}catch{reject();}
  if(url.protocol!=='https:'||url.hostname!=='s3.amazonaws.com'||url.port||url.username||url.password||url.search||url.href.includes('?'))reject();
  if(/[%\\]/.test(url.pathname)||/[\\]/.test(value))reject();
  url.pathname=url.pathname.replace(/\/{2,}/g,'/');
  url.hash='';
  try{url=new URL(url.href);}catch{reject();}
  if(!url.pathname.startsWith('/echo.api/')||url.pathname==='/echo.api/')reject();
  return url.href;
}
export async function readBounded(message,max=MAX_BODY){
  const advertised=message.headers.get('content-length');
  if(advertised!==null&&(!/^\d+$/.test(advertised)||Number(advertised)>max))reject();
  if(!message.body)reject();
  const reader=message.body.getReader();
  const chunks=[];let length=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>max){await reader.cancel();reject();}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  return Buffer.concat(chunks,length);
}
export function validateEnvelope(event,skillId,now){
  if(!event||event.version!=='1.0'||typeof event.request?.type!=='string'||typeof event.request?.requestId!=='string'||!event.request.requestId)reject();
  const stamp=event.request.timestamp;
  if(typeof stamp!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(stamp))reject();
  const sent=Date.parse(stamp);
  if(!Number.isFinite(sent)||Math.abs(+now-sent)>TOLERANCE)reject();
  if(event.context?.System?.application?.applicationId!==skillId||
    (event.session&&event.session.application?.applicationId!==skillId))reject();
}
function decodeSignature(s){
  // Standard base64 only. RSA signatures must not be empty or oversized.
  if(typeof s!=='string'||s.length>2048||!s.length||!(/^[A-Za-z0-9+/]+={0,2}$/).test(s)||s.length%4!==0)reject();
  const bytes=Buffer.from(s,'base64');
  if(bytes.toString('base64')!==s||bytes.length<128||bytes.length>1024)reject();
  return bytes;
}
function parsePemChain(pem){
  const matches=pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)||[];
  if(matches.length<1||matches.length>6||pem.replace(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,'').trim())reject();
  return matches.map(x=>new X509Certificate(x));
}
function dates(cert,now){
  const from=Date.parse(cert.validFrom),to=Date.parse(cert.validTo);
  if(!Number.isFinite(from)||!Number.isFinite(to)||+now<from||+now>to)reject();
  return to;
}
function digitalSignatureAllowed(certificate){
  const extension=certificate.extensions?.find(e=>e.extnID==='2.5.29.15');
  if(!extension)return true;
  const bytes=extension.parsedValue?.valueBlock?.valueHexView;
  return Boolean(bytes?.length&&(bytes[0]&0x80));
}
const toPki=cert=>Certificate.fromBER(cert.raw);
const cryptoEngine=new CryptoEngine({name:'worker-webcrypto',crypto:globalThis.crypto,subtle:globalThis.crypto.subtle});
export async function validateChain(pem,now,trustStore=roots){
  const chain=parsePemChain(pem);
  const leaf=chain[0],last=chain.at(-1);
  const expiresAt=Math.min(...chain.map(cert=>dates(cert,now)));
  // No CN fallback, wildcard SANs or CA certificates used as signing leaves.
  if(leaf.ca||leaf.publicKey.asymmetricKeyType!=='rsa'||leaf.publicKey.asymmetricKeyDetails?.modulusLength<2048||
    leaf.checkHost(SAN,{subject:'never',wildcards:false})!==SAN)reject();
  for(let i=1;i<chain.length;i++){
    if(!chain[i].ca||!chain[i-1].checkIssued(chain[i])||!chain[i-1].verify(chain[i].publicKey))reject();
  }
  // Only candidate roots from the independently generated trust store; never
  // treat a downloaded/self-signed certificate as trusted.
  const candidates=Object.hasOwn(trustStore,last.issuer)?trustStore[last.issuer]:[];
  const anchors=candidates.map(pem=>new X509Certificate(pem)).filter(root=>{
    try{
      dates(root,now);
      return root.ca&&(last.raw.equals(root.raw)||(last.checkIssued(root)&&last.verify(root.publicKey)));
    }catch{return false;}
  });
  if(!anchors.length)reject();
  const leafPki=toPki(leaf);
  if(!digitalSignatureAllowed(leafPki))reject();
  // PKIjs validates certificate paths (including CA constraints, name
  // constraints and validity). Reverse the Alexa leaf-first chain for the
  // engine, which expects the end-entity as the final element.
  const certs=[...chain].reverse().map(toPki);
  const validator=new CertificateChainValidationEngine({trustedCerts:anchors.map(toPki),certs,checkDate:now});
  const result=await validator.verify({},cryptoEngine);
  if(result.result!==true)reject();
  return {key:leaf.publicKey,validUntil:Math.min(expiresAt,...anchors.map(root=>Date.parse(root.validTo)),+now+TTL)};
}

export function createVerifier({fetchImpl=fetch,clock=()=>new Date(),trustStore=roots}={}){
  // Cache successful validation only, bounded by certificate expiry and
  // 15 minutes. No request-bound fetch promises or raw user data retained.
  const cache=new Map();
  return async function verifyRequest(request,skillId){
    const url=certificateUrl(request.headers.get('signaturecertchainurl'));
    const signature=decodeSignature(request.headers.get('signature-256'));
    const raw=await readBounded(request);
    let event;
    try{event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}catch{reject();}
    // Cheap rejection before certificate fetch. This data remains untrusted
    // and is not dispatched until after the cryptographic checks.
    validateEnvelope(event,skillId,clock());
    try{
      let cached=cache.get(url);
      if(!cached||cached.validUntil<=+clock()){
        cache.delete(url);
        const res=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(3000),headers:{Accept:'application/x-pem-file, text/plain'}});
        if(!res.ok)reject();
        const chain=new TextDecoder('utf-8',{fatal:true}).decode(await readBounded(res,MAX_CHAIN));
        cached=await validateChain(chain,clock(),trustStore);
        // Don't cache invalid request signatures.
        if(!verifySignature('RSA-SHA256',raw,cached.key,signature))reject();
        if(cache.size>=4)cache.delete(cache.keys().next().value);
        cache.set(url,cached);
      }else if(!verifySignature('RSA-SHA256',raw,cached.key,signature)){
        // Do not let unauthenticated requests evict a validated certificate.
        // Same-URL certificate rotation is picked up at the bounded TTL.
        reject();
      }
    }catch{reject();}
    validateEnvelope(event,skillId,clock());
    return event;
  };
}
