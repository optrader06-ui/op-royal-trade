// OP ROYAL strategy validation v2
// Deterministic OHLC heuristic. It is not proof of institutional activity or a guaranteed signal.
(function () {
  "use strict";
  const body = c => Math.abs(c.close - c.open);
  const pivotLow = (a,i) => i >= 2 && i < a.length-2 && a[i].low < a[i-1].low && a[i].low < a[i-2].low && a[i].low < a[i+1].low && a[i].low < a[i+2].low;
  const pivotHigh = (a,i) => i >= 2 && i < a.length-2 && a[i].high > a[i-1].high && a[i].high > a[i-2].high && a[i].high > a[i+1].high && a[i].high > a[i+2].high;
  const fmt = n => Number.isFinite(n) ? n.toFixed(2) : "—";
  function bias(a) {
    if (!Array.isArray(a) || a.length < 55) return "UNAVAILABLE";
    const closes = a.map(c=>c.close);
    const sma = n => closes.slice(-n).reduce((s,v)=>s+v,0)/n;
    const fast=sma(20), slow=sma(50), last=closes[closes.length-1];
    if (last>fast && fast>slow) return "BUY";
    if (last<fast && fast<slow) return "SELL";
    return "NEUTRAL";
  }
  function analyze(candles, context) {
    const a=Array.isArray(candles)?candles:[];
    const ctx=context||{};
    const empty={verdict:"WAIT",direction:null,entry:null,sl:null,tp1:null,tp2:null,tp3:null,rr:null,
      steps:{sweep:"Not confirmed",mss:"Waiting for sweep",displacement:"Waiting for MSS",retest:"Waiting for FVG / OB retest"},
      reason:"Insufficient candle history for validation.",details:[],mtf:{m15:"UNAVAILABLE",h1:"UNAVAILABLE"}};
    if(a.length<60) return empty;
    const m15=bias(ctx.m15), h1=bias(ctx.h1);
    let best=null;
    const start=Math.max(2,a.length-55);
    for(let i=start;i<a.length-3;i++){
      let lo=null,hi=null;
      for(let p=Math.max(2,i-40);p<i;p++){
        if(pivotLow(a,p))lo={price:a[p].low,index:p};
        if(pivotHigh(a,p))hi={price:a[p].high,index:p};
      }
      if(!lo||!hi)continue;
      const bull=a[i].low<lo.price&&a[i].close>lo.price;
      const bear=a[i].high>hi.price&&a[i].close<hi.price;
      if(!bull&&!bear)continue;
      const dir=bull?"BUY":"SELL", level=bull?hi.price:lo.price, extreme=bull?a[i].low:a[i].high;
      for(let j=i+1;j<=Math.min(a.length-1,i+12);j++){
        const mss=bull?a[j].close>level:a[j].close<level;
        if(!mss)continue;
        const sample=a.slice(Math.max(0,j-20),j);
        const avg=sample.reduce((s,c)=>s+body(c),0)/Math.max(1,sample.length);
        const displacement=body(a[j])>=avg*1.35&&(bull?a[j].close>a[j].open:a[j].close<a[j].open);
        if(!displacement)break;
        const fvg=j>=2&&(bull?a[j].low>a[j-2].high:a[j].high<a[j-2].low);
        // Last opposing candle in the three candles before displacement is the candidate OB.
        let ob=null;
        for(let q=j-1;q>=Math.max(i+1,j-3);q--){
          const opposing=bull?a[q].close<a[q].open:a[q].close>a[q].open;
          if(opposing){ob={low:a[q].low,high:a[q].high,index:q};break;}
        }
        const fvgZone=fvg?(bull?{low:a[j-2].high,high:a[j].low}: {low:a[j].high,high:a[j-2].low}):null;
        if(!fvgZone&&!ob)break;
        for(let k=j+1;k<Math.min(a.length,j+16);k++){
          const inFvg=fvgZone&&a[k].low<=fvgZone.high&&a[k].high>=fvgZone.low&&(bull?a[k].close>=fvgZone.low:a[k].close<=fvgZone.high);
          const inOb=ob&&a[k].low<=ob.high&&a[k].high>=ob.low&&(bull?a[k].close>=ob.low:a[k].close<=ob.high);
          if(!inFvg&&!inOb)continue;
          const entry=a[k].close, risk=bull?entry-extreme:extreme-entry;
          if(!(risk>0))continue;
          best={dir,i,j,k,level,extreme,entry,risk,time:a[k].time,
            retest:inFvg&&inOb?"FVG + OB":inFvg?"FVG":"OB",
            zone:inFvg?fvgZone:ob,obFound:!!ob,fvgFound:!!fvgZone};
        }
      }
    }
    if(!best)return {...empty,mtf:{m15,h1},steps:{sweep:"No recent confirmed sweep",mss:"Not confirmed",displacement:"Not confirmed",retest:"Not confirmed"},reason:"Complete Sweep → MSS → Displacement → FVG/OB retest sequence not found in the latest candle window."};
    const mtfOK=m15===best.dir&&h1===best.dir;
    if(!mtfOK)return {...empty,mtf:{m15,h1},steps:{sweep:"Confirmed · "+a[best.i].time,mss:"Confirmed · "+a[best.j].time,displacement:"Confirmed · body ≥ 1.35× average",retest:best.retest+" retest found · "+best.time},reason:"Execution-timeframe sequence found, but 15m and 1h directional bias do not both agree. Filtered to WAIT." ,details:["Candidate direction: "+best.dir,"Candidate zone: "+fmt(best.zone.low)+" – "+fmt(best.zone.high)],candidate:best.dir};
    const sign=best.dir==="BUY"?1:-1;
    return {verdict:best.dir,direction:best.dir,entry:best.entry,sl:best.extreme,
      tp1:best.entry+sign*best.risk,tp2:best.entry+sign*best.risk*2,tp3:best.entry+sign*best.risk*3,rr:"1:1 / 1:2 / 1:3",
      steps:{sweep:"Confirmed · "+a[best.i].time,mss:"Confirmed · "+a[best.j].time,displacement:"Confirmed · body ≥ 1.35× average",retest:best.retest+" retest confirmed · "+best.time},
      reason:"Execution sequence and 15m + 1h directional filters agree. Rule-based OHLC heuristic; validate manually.",
      details:["15m bias: "+m15,"1h bias: "+h1,"Retest zone: "+fmt(best.zone.low)+" – "+fmt(best.zone.high),"Targets are 1R / 2R / 3R projections, not detected liquidity pools."],
      mtf:{m15,h1}};
  }
  window.OPRoyalStrategy={analyze,fmt,bias};
})();