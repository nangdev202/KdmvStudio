const fs=require('fs');const path=require('path');
for(const target of ['dist','tsconfig.tsbuildinfo'])fs.rmSync(path.resolve(__dirname,'..',target),{recursive:true,force:true});
