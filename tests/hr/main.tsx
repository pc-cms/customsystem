import {createRoot} from "react-dom/client";
import {BrowserRouter} from "react-router-dom";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import AttendanceMonthly from "../../src/pages/AttendanceMonthly";
import {Directory} from "../../src/components/hr/Directory";
import {people} from "./fixtures";
import "../../src/index.css";
const client=new QueryClient();
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={client}><BrowserRouter>
{location.pathname==="/staff/master"?<Directory site="a" employees={people as any} canEdit photo={()=>null}/>:<AttendanceMonthly/>}
</BrowserRouter></QueryClientProvider>);