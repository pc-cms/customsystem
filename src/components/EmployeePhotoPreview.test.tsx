import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {EmployeePhotoPreview} from "./EmployeePhotoPreview";
import {StaffPhoto} from "./people/StaffPhoto";
const m=vi.hoisted(()=>({signed:vi.fn()}));
vi.mock("@/components/SignedImage",()=>({SignedImage:({src,bucket,alt,onError}:any)=>{
 m.signed({src,bucket});return <img alt={alt} src="/synthetic-profile.jpg" onError={onError}/>;
}}));
beforeEach(()=>{
 m.signed.mockClear();
 vi.stubGlobal("ResizeObserver",class {observe(){}unobserve(){}disconnect(){}});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function mount(photoUrl:string|null="employee/portrait.jpg"){
 return render(<div style={{overflow:"hidden",height:28}}><EmployeePhotoPreview employeeId="employee" name="Synthetic colleague" photoUrl={photoUrl}><span>Portrait</span></EmployeePhotoPreview></div>);
}
describe("employee photo preview",()=>{
 it("loads the enlarged signed photo only on hover, outside the clipped table, and closes on leave",async()=>{
  const view=mount();
  expect(m.signed).not.toHaveBeenCalled();
  const trigger=screen.getByLabelText("Photo preview for Synthetic colleague");
  fireEvent.pointerEnter(trigger);
  const card=await screen.findByRole("figure",{name:"Enlarged photo of Synthetic colleague"});
  expect(document.body).toContainElement(card);
  expect(view.container).not.toContainElement(card);
  expect(m.signed).toHaveBeenCalledWith({src:"employee/portrait.jpg",bucket:"employee-photos"});
  fireEvent.pointerLeave(trigger);
  await waitFor(()=>expect(screen.queryByRole("figure")).not.toBeInTheDocument());
 });
 it("opens by keyboard focus and closes with Escape",async()=>{
  mount();
  fireEvent.focus(screen.getByLabelText("Photo preview for Synthetic colleague"));
  await screen.findByRole("figure");
  fireEvent.keyDown(screen.getByLabelText("Photo preview for Synthetic colleague"),{key:"Escape"});
  await waitFor(()=>expect(screen.queryByRole("figure")).not.toBeInTheDocument());
 });
 it.each([null,"https://outside.example/face.jpg","other/portrait.jpg","employee/../other/face.jpg",
  "https://cms.example/storage/v1/object/public/other-bucket/employee/photo.jpg",
  "https://cms.example/storage/v1/object/public/employee-photos/employee/%ZZ.jpg"])(
  "keeps the existing child without signing an absent or unscoped photo %s",photo=>{
   mount(photo);expect(screen.getByText("Portrait")).toBeInTheDocument();
   expect(screen.queryByLabelText("Photo preview for Synthetic colleague")).toBeNull();
   expect(m.signed).not.toHaveBeenCalled();
  });
 it("shows an unavailable message after an image error",async()=>{
  mount();fireEvent.pointerEnter(screen.getByLabelText("Photo preview for Synthetic colleague"));
  const card=await screen.findByRole("figure");
  fireEvent.error(card.querySelector("img")!);
  expect(screen.getByText("Photo unavailable")).toBeInTheDocument();
 });
 it("keeps the Check-in profile action and avoids a nested focus stop",async()=>{
  const open=vi.fn();
  const person={id:"employee",full_name:"Synthetic colleague",label:"Synthetic colleague",photo_url:"employee/portrait.jpg",has_card:false,active:true};
  render(<button onClick={open} aria-label="Open staff profile"><StaffPhoto person={person} compact/></button>);
  const image=screen.getByRole("img",{name:"Synthetic colleague"});
  const trigger=image.closest("[data-state]")!;
  expect(trigger).not.toHaveAttribute("tabindex");
  fireEvent.pointerEnter(trigger);
  await screen.findByRole("figure");
  expect(fireEvent.touchStart(trigger)).toBe(true);
  fireEvent.click(image);expect(open).toHaveBeenCalledTimes(1);
 });
});
