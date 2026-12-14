import {createContext,useContext} from "react";
export const SyntheticAuth=createContext({casinoId:"",user:{id:""},roles:[] as string[]});
export const useAuth=()=>useContext(SyntheticAuth);

export const useCasino=()=>({activeCasino:{id:"synthetic-casino",code:"ARU"}});
