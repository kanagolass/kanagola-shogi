import {rewards} from './rewards.js';
import {build} from 'esbuild';
import {readFileSync,writeFileSync} from 'node:fs';
const bundle = async entry => (await build({
  entryPoints:[entry], bundle:true, write:false, format:entry === 'worker.mjs' ? 'iife' : 'esm', define:entry === 'worker.mjs' ? {'import.meta.url':'self.location.href'} : {}, target:'esnext', external:['module']
})).outputFiles[0].text;
const worker = (await bundle('worker.mjs')).replace('__WASM__',()=>readFileSync('yaneuraou.wasm').toString('base64'));
const app = await bundle('app.js');
const rewardImages = JSON.stringify(Object.fromEntries(rewards.map(({filename})=>
  [filename,'data:image/webp;base64,'+readFileSync(filename).toString('base64')])));
const kanaPoses = JSON.stringify(Object.fromEntries(['thinking','celebrate','encourage'].map(pose=>
  [pose,'data:image/webp;base64,'+readFileSync('mini_kana_'+pose+'.webp').toString('base64')])));
const bgmTracks = JSON.stringify(Object.fromEntries(['title','match','study'].map(track=>
  [track,'data:audio/mpeg;base64,'+readFileSync('bgm_'+track+'.mp3').toString('base64')])));
const html = readFileSync('template.html','utf8').replace('__BGM_TRACKS__',()=>bgmTracks).replace('__BGM_CODE__',()=>readFileSync('bgm.js','utf8')).replace('__WOOD_IMAGE__',()=>readFileSync('kaya_board.webp').toString('base64')).replace('__KOMA_FONT__',()=>readFileSync('koma_notofont.woff').toString('base64')).replace('__KANA_POSES__',()=>kanaPoses).replace('__REWARD_IMAGES__',()=>rewardImages).replace('__STUDIO_SPLASH__',()=>readFileSync('studio_splash.webp').toString('base64')).replace('__TITLE_IMAGE__',()=>readFileSync('title_scene.png').toString('base64')).replace('__KANA_IMAGE__',()=>readFileSync('mini_kana_shogi.png').toString('base64')).replace('__WORKER_CODE__',()=>worker.replaceAll('</script','<\\/script')).replace('__APP_CODE__',()=>app.replaceAll('</script','<\\/script'));
writeFileSync(process.argv[2] || 'kanagola_shogi.html',html);
