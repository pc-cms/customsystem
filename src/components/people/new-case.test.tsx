import {render,fireEvent,screen,waitFor,cleanup} from "@testing-library/react";
import {it,expect,vi,afterEach} from "vitest";
import {NewCase} from "./NewCase";
const rpc=vi.hoisted(()=>vi.fn());
vi.mock("./people-api",()=>({peopleRpc:rpc}));
afterEach(cleanup);
it.each(["manager","hr"])("opens a direct case as %s without an incident",async actor=>{
  const created=vi.fn();
  rpc.mockResolvedValue({matter_id:"new"});
  render(<NewCase actor={actor} site="local" created={created} options={{
    employees:[{id:"employee",label:"Example"}],managers:[{id:"manager",label:"Manager A"}],hr:[{id:"hr",label:"HR A"}]
  }}/>);
  fireEvent.click(screen.getByRole("button",{name:/New case/}));
  const [person,partner]=screen.getAllByRole("combobox");
  fireEvent.change(person,{target:{value:"employee"}});
  fireEvent.change(partner,{target:{value:actor==="hr"?"manager":"hr"}});
  fireEvent.change(screen.getByLabelText("Facts"),{target:{value:"Synthetic facts"}});
  fireEvent.click(screen.getByRole("button",{name:"Create case"}));
  await waitFor(()=>expect(created).toHaveBeenCalledWith("new"));
  expect(rpc).toHaveBeenCalledWith("cms_case_direct",{p_casino:"local",p_manager:"manager",p_employee:"employee",p_hr:"hr",p_facts:"Synthetic facts",p_request:expect.any(String)});
});
