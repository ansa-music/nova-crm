export interface Hero {turn(delta:number):void;zoom():void;dispose():void}
export function mountHero(el:HTMLElement,color:number,photo:string|null,onError:()=>void):Hero;
