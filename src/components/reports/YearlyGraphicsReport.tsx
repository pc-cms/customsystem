import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { PageSection } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { formatNumberSpaces } from '@/lib/currency';
import { GraphicsChart, GRAPHICS_COLORS as colors, type GraphicsSeries } from './GraphicsChart';
import { eatYearMonth, graphicsPoints, graphicsTablePoints, type GraphicsData } from './graphics-model';

const overview: GraphicsSeries[] = [
  {key:'dropTable',name:'Drop Table',color:colors[0]}, {key:'resultTable',name:'Result Table',color:colors[1]},
  {key:'dropSlots',name:'Drop Slots',color:colors[2]}, {key:'resultSlots',name:'Result Slots',color:colors[3]},
  {key:'headCount',name:'HeadCount',color:colors[4],axis:'right',kind:'bar'},
];
export default function YearlyGraphicsReport() {
  const { casinoId } = useAuth();
  const [params,setParams] = useSearchParams();
  const current = eatYearMonth();
  const requested = Number(params.get('year'));
  const year = Number.isInteger(requested) && requested >= 2000 && requested <= current.year ? requested : current.year;
  const setYear = (next: number) => setParams(prev => { const p = new URLSearchParams(prev); p.set('year',String(next)); return p; });
  const [grouping,setGrouping] = useState<'game'|'table'>('game');
  const [metric,setMetric] = useState<'drop'|'result'>('result');
  const query = useQuery({
    queryKey:['yearly-graphics-v3',casinoId,year], enabled:!!casinoId, staleTime:60_000,
    placeholderData:(previous, previousQuery) => previousQuery?.queryKey[1] === casinoId ? previous : undefined,
    queryFn:async ():Promise<GraphicsData> => {
      const {data,error} = await supabase.rpc('graphics_yearly',{_casino_id:casinoId!,_year:year});
      if(error) throw error;
      const payload = data as unknown as Omit<GraphicsData,'year'>;
      return {...payload,year};
    },
  });
  const displayYear = query.data?.year ?? year;
  const points = graphicsPoints(query.data?.monthly ?? [],displayYear);
  const details = graphicsTablePoints(query.data?.tables ?? [],displayYear,grouping,metric);
  return <>
    <PageSection title={`Yearly overview · ${displayYear}`} titleRight={<div className="flex items-center gap-1"><Button aria-label="Previous year" variant="outline" size="icon" className="h-8 w-8" disabled={year<=2000} onClick={()=>setYear(year-1)}><ChevronLeft className="h-4 w-4"/></Button><span className="w-14 text-center font-mono text-sm">{year}</span><Button aria-label="Next year" variant="outline" size="icon" className="h-8 w-8" disabled={year>=current.year} onClick={()=>setYear(year+1)}><ChevronRight className="h-4 w-4"/></Button></div>}>
      {query.isPending && <p role="status" className="text-xs text-muted-foreground">Loading…</p>}
      {query.isFetching && !query.isPending && <p role="status" className="text-xs text-muted-foreground">Updating…</p>}
      {query.isError && <div role="alert" className="text-sm text-destructive">Unable to load Graphics. <Button variant="outline" size="sm" onClick={()=>query.refetch()}>Retry</Button></div>}
      {query.data && <><GraphicsChart title="Yearly overview" points={points} series={overview} rightUnit="count"/>
        <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5">{overview.map(s => { const values = points.map(p=>p[s.key as keyof typeof p]).filter((v):v is number=>typeof v==='number'); return <div key={s.key} className="cms-panel p-2.5"><p className="text-[10px] text-muted-foreground">{s.name}</p><p className="mt-1 font-mono text-sm">{values.length ? formatNumberSpaces(Math.round(values.reduce((a,b)=>a+b,0))) : 'Unknown'}</p></div>; })}</div>
        <p className="mt-2 text-[10px] text-muted-foreground">Monthly totals · current casino · completed months only · click legend to toggle series</p></>}
    </PageSection>
    {query.data && <>
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <PageSection title="Slots"><GraphicsChart title="Slots" points={points} rightUnit="%" series={[{key:'dropSlots',name:'Drop',color:colors[2],kind:'bar'},{key:'resultSlots',name:'Result',color:colors[3]},{key:'holdSlots',name:'Hold %',color:colors[4],axis:'right'}]}/></PageSection>
        <PageSection title="Tables"><GraphicsChart title="Tables" points={points} rightUnit="%" series={[{key:'dropTable',name:'Drop',color:colors[0],kind:'bar'},{key:'resultTable',name:'Result',color:colors[1]},{key:'holdTable',name:'Hold %',color:colors[4],axis:'right'}]}/></PageSection>
      </div>
      <PageSection title="Table details" titleRight={<div className="flex flex-wrap gap-1"><Button size="sm" variant={grouping==='game'?'secondary':'outline'} aria-pressed={grouping==='game'} onClick={()=>setGrouping('game')}>By game</Button><Button size="sm" variant={grouping==='table'?'secondary':'outline'} aria-pressed={grouping==='table'} onClick={()=>setGrouping('table')}>By table</Button><Button size="sm" variant={metric==='drop'?'secondary':'outline'} aria-pressed={metric==='drop'} onClick={()=>setMetric('drop')}>Drop</Button><Button size="sm" variant={metric==='result'?'secondary':'outline'} aria-pressed={metric==='result'} onClick={()=>setMetric('result')}>Result</Button></div>}>
        {details.series.length ? <GraphicsChart key={`${grouping}-${metric}`} title="Table details" points={details.points} series={details.series.map((s,i)=>({...s,color:colors[i%colors.length]}))}/> : <p className="text-xs text-muted-foreground">No table data available for this year.</p>}
      </PageSection>
      <PageSection title="Players"><GraphicsChart title="Players" count points={points} series={[{key:'headCount',name:'Visits',color:colors[0],kind:'bar'},{key:'uniquePlayers',name:'Unique Players',color:colors[1]},{key:'newPlayers',name:'New Players',color:colors[3],kind:'bar'}]}/></PageSection>
    </>}
  </>;
}
