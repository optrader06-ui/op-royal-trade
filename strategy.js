// OP ROYAL JARVIS MTF engine v3
// Deterministic OHLC pattern validation. Not proof of institutional activity.
(function () {
  "use strict";
  const body = c => Math.abs(c.close - c.open);
  const fmt = n => Number.isFinite(n) ? n.toFixed(2) : "—";
  // Twelve Data candle timestamps are requested in UTC and commonly omit the Z suffix.
  function candleTimeMs(value) {
    if (typeof value !== "string" || !value) return NaN;
    const normalized = /^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}$/.test(value)
      ? value.replace(" ", "T") + "Z" : value;
    return Date.parse(normalized);
  }
  const valid = a => Array.isArray(a) && a.length >= 20 && a.every(c =>
    [c.open,c.high,c.low,c.close].every(Number.isFinite));
  const pivotLow = (a,i) => i>=2 && i<a.length-2 && a[i].low<a[i-1].low && a[i].low<a[i-2].low && a[i].low<a[i+1].low && a[i].low<a[i+2].low;
  const pivotHigh = (a,i) => i>=2 && i<a.length-2 && a[i].high>a[i-1].high && a[i].high>a[i-2].high && a[i].high>a[i+1].high && a[i].high>a[i+2].high;
  function findSweep(a) {
    if (!valid(a)) return null;
    let found=null;
    const start=Math.max(45,a.length-35);
    for(let i=start;i<a.length;i++){
      let low=null,high=null;
      for(let p=Math.max(2,i-45);p<i-2;p++){
        if(pivotLow(a,p))low=a[p].low;
        if(pivotHigh(a,p))high=a[p].high;
      }
      if(low!==null && a[i].low<low && a[i].close>low) found={dir:"BUY",extreme:a[i].low,level:low,time:a[i].time,index:i};
      if(high!==null && a[i].high>high && a[i].close<high) found={dir:"SELL",extreme:a[i].high,level:high,time:a[i].time,index:i};
    }
    return found;
  }
  function findMss(a, sweep) {
    if(!valid(a)||!sweep)return null;
    const after=a.map((c,i)=>({c,i})).filter(x=>String(x.c.time)>=String(sweep.time));
    if(after.length<8)return null;
    const first=after[0].i;
    for(let i=first+2;i<a.length;i++){
      let level=null;
      for(let p=Math.max(first,i-35);p<i-2;p++){
        if(sweep.dir==="BUY"&&pivotHigh(a,p))level=a[p].high;
        if(sweep.dir==="SELL"&&pivotLow(a,p))level=a[p].low;
      }
      if(level===null)continue;
      const c=a[i], broke=sweep.dir==="BUY"?c.close>level:c.close<level;
      if(!broke)continue;
      const sample=a.slice(Math.max(0,i-20),i), avg=sample.reduce((s,x)=>s+body(x),0)/Math.max(1,sample.length);
      const impulse=body(c)>=avg*1.35 && (sweep.dir==="BUY"?c.close>c.open:c.close<c.open);
      if(!impulse)continue;
      let ob=null;
      for(let q=i-1;q>=Math.max(first,i-4);q--){
        if(sweep.dir==="BUY"?a[q].close<a[q].open:a[q].close>a[q].open){ob={low:a[q].low,high:a[q].high};break;}
      }
      const fvg=i>=2&&(sweep.dir==="BUY"?c.low>a[i-2].high:c.high<a[i-2].low);
      const zone=fvg?(sweep.dir==="BUY"?{low:a[i-2].high,high:c.low}:{low:c.high,high:a[i-2].low}):ob;
      if(zone)return {dir:sweep.dir,level,time:c.time,index:i,zone,ob,fvg,extreme:sweep.extreme};
    }
    return null;
  }
  function analyze(ctx) {
    const empty={verdict:"WAIT",direction:null,entry:null,sl:null,tp1:null,tp2:null,tp3:null,rr:null,
      steps:{liquidity:"Waiting for 1D / 4H / 1H sweep",mss:"Waiting for 15M / 5M MSS",displacement:"Waiting for displacement",retest:"Waiting for 1M FVG / OB retest"},
      reason:"Waiting for complete multi-timeframe confirmation.",details:[],mtf:{}};
    const d=ctx||{}, frames=d.frames||{};
    const sweeps=["1day","4h","1h"].map(tf=>({tf,sweep:findSweep(frames[tf])})).filter(x=>x.sweep);
    if(!sweeps.length)return {...empty,reason:"No recent confirmed liquidity sweep found on 1D, 4H or 1H."};
    const sweep=sweeps.sort((a,b)=>String(b.sweep.time).localeCompare(String(a.sweep.time)))[0].sweep;
    const mssCandidates=["15min","5min"].map(tf=>({tf,mss:findMss(frames[tf],sweep)})).filter(x=>x.mss);
    if(!mssCandidates.length)return {...empty,steps:{...empty.steps,liquidity:sweep.dir+" sweep confirmed · "+sweep.time},reason:"Higher-timeframe sweep found, but no matching 15M / 5M MSS with displacement after it."};
    const chosen=mssCandidates.sort((a,b)=>String(b.mss.time).localeCompare(String(a.mss.time)))[0];
    const mss=chosen.mss, one=frames["1min"];
    if(!valid(one))return {...empty,steps:{...empty.steps,liquidity:sweep.dir+" sweep · "+sweep.time,mss:chosen.tf+" MSS · "+mss.time,displacement:"Confirmed · body ≥ 1.35× average"},reason:"1M entry candles unavailable; no entry can be validated."};
    // A 1M candle is confirmed only after its full one-minute interval has elapsed.
    // Never use an in-progress candle close as an actionable entry.
    const closedOne=one.filter(c=>{
      const t=candleTimeMs(c.time);
      return Number.isFinite(t) && t+60_000<=Date.now();
    });
    if(!closedOne.length)return {...empty,steps:{...empty.steps,liquidity:sweep.dir+" sweep · "+sweep.time,mss:chosen.tf+" MSS · "+mss.time,displacement:"Confirmed · body ≥ 1.35× average"},reason:"No fully closed 1M candle is available yet; waiting for candle close."};
    // Only the newest closed 1M candle may validate an actionable retest.
    // A historical touch must never create a stale entry after price has moved away.
    const latestIndex=closedOne.length-1, latest=closedOne[latestIndex];
    const touches=latest.low<=mss.zone.high&&latest.high>=mss.zone.low;
    const holds=sweep.dir==="BUY"?latest.close>=mss.zone.low:latest.close<=mss.zone.high;
    const retest=String(latest.time)>String(mss.time)&&touches&&holds
      ?{c:latest,index:latestIndex}:null;
    const steps={liquidity:sweep.dir+" sweep · "+sweep.time,mss:chosen.tf+" MSS · "+mss.time,displacement:"Confirmed · body ≥ 1.35× average",retest:retest?"1M "+(mss.fvg&&mss.ob?"FVG / OB":mss.fvg?"FVG":"OB")+" retest · "+retest.c.time:"Waiting for 1M retest"};
    if(!retest)return {...empty,steps,reason:"Sweep, MSS and displacement confirmed. WAIT until price retests the 1M FVG / OB zone."};
    const entry=retest.c.close, dir=sweep.dir, sign=dir==="BUY"?1:-1;
    const nearby=closedOne.slice(Math.max(0,retest.index-12),retest.index+1);
    const local=dir==="BUY"?Math.min(...nearby.map(c=>c.low)):Math.max(...nearby.map(c=>c.high));
    const sl=dir==="BUY"?Math.min(local,sweep.extreme):Math.max(local,sweep.extreme);
    const risk=Math.abs(entry-sl);
    if(!(risk>0))return {...empty,steps,reason:"Invalid 1M structure stop; filtered to WAIT."};
    const pool=[];
    ["1day","4h","1h"].forEach(tf=>(frames[tf]||[]).forEach(c=>pool.push(dir==="BUY"?c.high:c.low)));
    const targets=pool.filter(v=>dir==="BUY"?v>entry:v<entry).sort((a,b)=>dir==="BUY"?a-b:b-a);
    const unique=targets.filter((v,i)=>i===0||Math.abs(v-targets[i-1])>risk*.15);
    const t1=unique[0]??entry+sign*risk, t2=unique[1]??entry+sign*risk*2, t3=unique[2]??entry+sign*risk*3;
    return {verdict:dir,direction:dir,entry,sl,tp1:t1,tp2:t2,tp3:t3,rr:"Liquidity targets (fallback 1R/2R/3R)",
      steps,reason:"1D/4H/1H sweep → 15M/5M MSS + displacement → 1M FVG/OB retest confirmed. OHLC heuristic; verify manually.",
      details:["Sweep direction: "+dir,"MSS timeframe: "+chosen.tf,"Entry zone: "+fmt(mss.zone.low)+" – "+fmt(mss.zone.high),"SL: beyond 1M local structure / sweep extreme","TPs: nearest higher-timeframe candle extremes; fallback to R multiples where unavailable."],
      mtf:{sweep:sweeps.map(x=>x.tf).join(", "),mss:chosen.tf,entry:"1min"}};
  }
  window.OPRoyalStrategy={analyze,fmt,findSweep,findMss};
})();