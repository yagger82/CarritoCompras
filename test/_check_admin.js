const fs=require('fs'),vm=require('vm');
const h=fs.readFileSync('frontend/admin.html','utf8');
const re=/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let m,i=0,errs=0;
while((m=re.exec(h))){i++;try{new vm.Script(m[1]);}catch(e){errs++;console.log('SCRIPT#'+i+' ERROR:'+e.message);}}
console.log('admin scripts:',i,'errores:',errs);
