import React from 'react';import{createRoot}from'react-dom/client';
import{StaffDayJournal}from'../../../src/components/people/StaffDayJournal';import'../../../src/index.css';import'../../../src/components/hr/staff-navigation.css';
createRoot(document.getElementById('root')!).render(<div className="p-4 space-y-3"><div className="border-b pb-3"><strong>HR / Staff Check-in</strong><p className="text-xs text-muted-foreground">TEST · Synthetic intervals only · No CMS connection · Save affects this fixture only</p></div><StaffDayJournal casinoId="synthetic" close={()=>{}}/></div>);
