'use strict';
// Generate trust anchors at build time from the bundled Mozilla CA store in
// Node.js, not the response supplied by an incoming request.
const {rootCertificates}=require('node:tls');
const {X509Certificate}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const index=Object.create(null);
for(const pem of rootCertificates){
  const cert=new X509Certificate(pem);
  if(!cert.ca)continue;
  (index[cert.subject]??=[]).push(pem);
}
if(Object.keys(index).length<50)throw Error('Node bundled CA store unavailable.');
fs.writeFileSync(path.join(__dirname,'..','worker','trust-store.generated.json'),JSON.stringify(index));
console.log('Generated a build-local index of '+Object.keys(index).length+' trusted CA subjects.');
