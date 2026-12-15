import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { usePeopleList } from "./PeopleList";

vi.mock("../people/StaffPhoto",()=>({StaffPhoto:()=>null}));
afterEach(cleanup);
const rows=[{id:"E10",team:"Pit",value:0},{id:"E2",team:"Floor",value:14},{id:"E1",team:"Pit",value:null}];
function List(){
 const list=usePeopleList(rows,[["Name",r=>r.id],["Value",r=>r.value]],[["All teams",r=>r.team]]);
 return <>{list.controls("Search")}<table><thead><tr>{list.headers}</tr></thead>
 <tbody>{list.rows.map(r=><tr key={r.id}><td>{r.id}</td></tr>)}</tbody></table></>;
}
const ids=()=>screen.getAllByRole("cell").map(el=>el.textContent);
it("sorts natural numbers, keeps zero and puts missing values last in both directions",()=>{
 render(<List/>);
 expect(ids()).toEqual(["E1","E2","E10"]);
 fireEvent.click(screen.getByText("Value"));
 expect(ids()).toEqual(["E10","E2","E1"]);
 fireEvent.click(screen.getByText("Value"));
 expect(ids()).toEqual(["E2","E10","E1"]);
 expect(screen.getByText("Value").closest("th")?.getAttribute("aria-sort")).toBe("descending");
 expect(rows[0].id).toBe("E10");
});
it("combines search and filters and keeps mobile sort on reset",()=>{
 render(<List/>);
 fireEvent.change(screen.getByLabelText("All teams"),{target:{value:"Pit"}});
 fireEvent.change(screen.getByLabelText("Sort by"),{target:{value:"1"}});
 expect(ids()).toEqual(["E10","E1"]);
 fireEvent.change(screen.getByLabelText("Search"),{target:{value:" e10 "}});
 expect(ids()).toEqual(["E10"]);
 fireEvent.click(screen.getByText("Reset"));
 expect(ids()).toEqual(["E10","E2","E1"]);
 expect(screen.queryByText("Reset")).toBeNull();
});
