const fs=require('fs');
const h=fs.readFileSync('frontend/index.html','utf8');
const re=/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let m,i=0,errs=0;
const vm=require('vm');
while((m=re.exec(h))){
  i++;
  try{ new vm.Script(m[1]); }
  catch(e){ errs++; console.log('SCRIPT#'+i+' ERROR: '+e.message); }
}
console.log('scripts inline:',i,'errores:',errs);
