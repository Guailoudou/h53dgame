import {render} from 'preact';
import {Help} from './hud';
import './game.css';

const root=document.querySelector<HTMLElement>('#hud')!;
function introduction(){
 render(<div class="shade"><article aria-label="湖边钓鱼"><small>摸鱼农场 / 单机试玩</small><h1>湖边钓鱼</h1><Help/>{/MicroMessenger/i.test(navigator.userAgent)&&<p>请点右上角，选择「在浏览器打开」。</p>}</article></div>,root);
}
introduction();
