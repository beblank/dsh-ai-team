import test from 'node:test';
import assert from 'node:assert/strict';
import {activeHumanGoal,exchangeContext,humanExcerpts,reviewHumanHistory} from '../lib/host/human-history.js';

test('long paired histories cover even the middle of old reports and keep unanswered inputs identifiable',async()=>{
	const pairs=Array.from({length:40},(_,i)=>({human:{seq:i*2+1,text:'输入'+i},report:i%3===0?null:
		{seq:i*2+2,text:'A'.repeat(8100)+'报告中段'+i+'B'.repeat(3900)}}));
	const fragments=[];
	const ask=async(_prompt,{inputs})=>{
		fragments.push(...inputs.filter(r=>r.role));
		return JSON.stringify({phases:[{through:inputs.length,goal:'原始汇报和请求',constraints:'保持只读'}]});
	};
	const result=await exchangeContext(pairs,{ask});
	for(const {human,report} of pairs){
		const rows=fragments.filter(r=>r.humanSeq===human.seq);
		assert.ok(rows.every(r=>r.reportSeq===(report?.seq??null)));
		assert.equal(rows.filter(r=>r.role==='human').map(r=>r.text).join(''),human.text);
		assert.equal(rows.filter(r=>r.role==='report').map(r=>r.text).join(''),report?.text??'');
	}
	assert.equal(result.exchangeOverview[0].start,1);
	assert.equal(result.exchangeOverview.at(-1).end,pairs.at(-1).human.seq);
	assert.ok(JSON.stringify(result.exchangeOverview).length<=12000);
	assert.deepEqual(result.exchanges.at(-1),pairs.at(-1));
});

test('long human messages reach the reviewer in full, stay ordered, and unchanged batches are reused',async()=>{
	const original='A'.repeat(7100)+'保留原始字段'+'B'.repeat(16000);
	const humans=[{seq:5,body:original},{seq:28,body:'短横线取代下划线'},{seq:45,body:'只读'}];
	const inputs=[],cache=new Map();
	const ask=async (_,{inputs:rows})=>{
		inputs.push(...rows);
		return JSON.stringify({phases:[{through:rows.length,goal:rows.some(s=>s.includes('保留原始字段'))?'保留原始字段':'对照',quote:'伪造的引文'}]});
	};
	const review=await reviewHumanHistory(humans,{ask,cache});
	assert.equal(inputs.join(''),humans.map(e=>e.body).join(''));
	assert.equal(review.compressed,true);
	assert.ok(review.overview.some(p=>p.goal==='保留原始字段'&&p.start===5));
	assert.equal(review.phases.at(-1).end,45);
	assert.ok(review.phases.every(p=>p.quote===''));
	await reviewHumanHistory(humans,{cache,ask:()=>assert.fail('unexpected model request')});
});

test('hierarchical review stays bounded while the phase list retains source ranges',async()=>{
	const humans=Array.from({length:140},(_,i)=>({seq:i+1,body:String(i)+'线索'.repeat(2400)}));
	const ask=async(_,{inputs})=>JSON.stringify({phases:[{through:inputs.length,goal:'保留目标'.repeat(35),constraints:'边界'.repeat(65)}]});
	const {overview,phases}=await reviewHumanHistory(humans,{ask});
	assert.ok(JSON.stringify(overview).length<=12000);
	assert.equal(overview[0].start,1);assert.equal(overview.at(-1).end,140);
	assert.ok(phases.length>overview.length);
});

test('incomplete model coverage falls back to clearly marked source extracts',async()=>{
	const humans=[1,2,3].map(seq=>({seq,body:'用户输入'+seq}));
	const {phases}=await reviewHumanHistory(humans,{ask:async()=>JSON.stringify({phases:[{through:1,goal:'半截'}]})});
	assert.deepEqual(phases,[{start:1,end:3,goal:'用户输入1 / 用户输入2 / 用户输入3',extract:true}]);
});

test('goal provenance and literal checks reject invented terms but allow a human phrase to be paraphrased',async()=>{
	const humans=[{seq:1,body:'给客户一张可核对的验收表，缺值写待采样。'}];
	let calls=0;
	const result=await activeHumanGoal(humans,{inputs:humans.map(h=>h.body)},async()=>{
		calls++;
		return JSON.stringify({objective:'交付验收表',evidence:calls===1?'并不存在的发言':'缺值写待采样',constraints:'样本缺失',
			anchors:['待采样','一张可核对的验收表','外部文件'],nextInput:'整理验收表，空值标待采样。'});
	});
	assert.equal(calls,2);assert.deepEqual(result.anchors,['待采样']);
});

test('compressed context retains a short middle correction alongside the goal and recent questions',()=>{
	const inputs=['交付验收表','分隔符改为短横线','背景字段'.repeat(4000),'默认值？'].map((body,seq)=>({body,seq}));
	const result=humanExcerpts(inputs);
	assert.deepEqual(result.map(r=>r.seq),[0,1,2,3]);
	assert.equal(result[1].body,inputs[1].body);
	assert.ok(result.reduce((n,r)=>n+r.body.length,0)<=8000);
});
