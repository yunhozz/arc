export const MOUSE_ON='\x1b[?1000h\x1b[?1003h\x1b[?1006h';
export const MOUSE_OFF='\x1b[?1003l\x1b[?1000l\x1b[?1006l';

export function parseMouse(text){
 if(text.startsWith('\x1b[M')){
  return text.length<6?'pending':{length:6,event:null};
 }
 if(!text.startsWith('\x1b[<'))return null;
 const sgr=/^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(text);
 if(!sgr)return /^\x1b\[<[0-9;]*$/.test(text)?'pending':null;

 const [bytes,button,x,y,action]=sgr;
 let event=null;
 if(action==='M'){
  const code=Number(button);
  const row=Number(y)-1,col=Number(x)-1;
  if(code&32)event={name:'move',row,col};
  else if(code===0)event={name:'click',row,col};
  else if(code===64||code===65)event={name:'wheel',direction:code===64?'up':'down',row,col};
 }
 return{length:bytes.length,event};
}
