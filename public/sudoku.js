// Sudoku: volles Gitter mischen, dann Felder leeren, solange die Lösung eindeutig bleibt
function make(k){const sh=a=>{for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a},ln=()=>sh([0,1,2]).flatMap(b=>sh([0,1,2]).map(x=>b*3+x)),d=sh([1,2,3,4,5,6,7,8,9]),R=ln(),C=ln();
 const sol=R.flatMap(r=>C.map(c=>d[(r*3+(r/3|0)+c)%9])),g=[...sol];
 const count=()=>{let best=-1,opt=null;for(let i=0;i<81;i++)if(!g[i]){const no=new Set(),r=i/9|0,c=i%9;for(let j=0;j<9;j++){no.add(g[r*9+j]);no.add(g[j*9+c]);no.add(g[((r/3|0)*3+(j/3|0))*9+(c/3|0)*3+j%3])}const o=[1,2,3,4,5,6,7,8,9].filter(x=>!no.has(x));if(!opt||o.length<opt.length){best=i;opt=o;if(o.length<2)break}}
  if(!opt)return 1;let n=0;for(const x of opt){g[best]=x;n+=count();if(n>1)break}g[best]=0;return n};
 let left=81;for(const i of sh([...Array(81).keys()])){if(left<=k)break;const o=g[i];g[i]=0;if(count()>1)g[i]=o;else left--}
 return {k,sol,g,f:g.map(Boolean),sel:-1}}

const $ = id => document.getElementById(id), LV = { leicht: 42, mittel: 34, schwer: 28 };
let su, level = 'leicht';
function draw() {
  $('su').innerHTML = su.g.map((x, i) => `<button data-c="${i}" class="${su.f[i] ? 'fix' : ''} ${su.sel === i ? 'sel' : ''} ${x && x !== su.sol[i] ? 'bad' : ''}" aria-label="Zeile ${(i / 9 | 0) + 1}, Spalte ${i % 9 + 1}, ${x || 'leer'}">${x || ''}</button>`).join('');
  document.querySelectorAll('[data-lvl]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lvl === level));
  $('won').textContent = su.g.every((x, i) => x === su.sol[i]) ? 'Geschafft!' : '';
  try { localStorage.setItem('sudoku', JSON.stringify({ su, level })); } catch { /* ohne Speichern weiterspielen */ }
}
document.querySelector('main').addEventListener('click', e => {
  const d = e.target.closest('button')?.dataset; if (!d) return;
  if (d.lvl) { level = d.lvl; su = make(LV[level]); }
  else if (d.c) su.sel = +d.c;
  else if (d.k && su.sel >= 0 && !su.f[su.sel]) su.g[su.sel] = +d.k;
  else return;
  const at = d.c; draw(); if (at) $('su').children[at].focus();
});
try { const o = JSON.parse(localStorage.getItem('sudoku')); if (o.su.g.length === 81 && LV[o.level]) ({ su, level } = o); } catch { /* neues Spiel */ }
su ??= make(LV[level]);
draw();
