const {dialog}=require('electron'),fs=require('fs');
async function save(win,{content,format}){const ext=format==='ass'?'ass':'srt',r=await dialog.showSaveDialog(win,{defaultPath:`captions.${ext}`,filters:[{name:ext.toUpperCase()+' subtitles',extensions:[ext]}]});if(r.canceled)return {ok:false};fs.writeFileSync(r.filePath,content,'utf8');return {ok:true,filePath:r.filePath}}
module.exports={save};
