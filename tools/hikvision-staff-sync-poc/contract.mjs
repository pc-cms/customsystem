export const route = "/staff-sync/v1";
export const isapi = "/ISAPI/AccessControl/UserInfo";
const terminalId = /^[0-9]+(?:-[0-9]+)*$/u;

export function validateProfile(job, capabilities) {
  return typeof job.employeeId === "string" && terminalId.test(job.employeeId) &&
    Number.isInteger(capabilities.maxId) && job.employeeId.length <= capabilities.maxId &&
    typeof job.name === "string" && job.name.startsWith("Synthetic ") &&
    Number.isInteger(capabilities.maxName) && [...job.name].length <= capabilities.maxName;
}

export function readback(row, job) {
  return row?.employeeNo === job.employeeId && row.name === job.name;
}

export function hasNoAccess(row) {
  return row.doorRight === "" && row.localUIRight === false &&
    Array.isArray(row.RightPlan) && row.RightPlan.length === 0 &&
    ["numOfFace","numOfFP","numOfCard"].every(key => row[key] === 0);
}

export function createPayload(job) {
  return {UserInfo:{
    employeeNo:job.employeeId, name:job.name, userType:"normal", checkUser:true,
    Valid:{enable:false,beginTime:"2026-01-01T00:00:00",endTime:"2037-12-31T23:59:59",timeType:"local"},
    localUIRight:false, doorRight:"", RightPlan:[],
  }};
}
