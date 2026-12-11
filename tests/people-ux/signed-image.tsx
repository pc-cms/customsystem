import type {ImgHTMLAttributes} from "react";import portrait from "./synthetic-portrait.svg";
// Synthetic illustration only; no production storage or private photos are requested.
export function SignedImage({src:_src,bucket:_bucket,...props}:ImgHTMLAttributes<HTMLImageElement>&{bucket?:string}){return <img {...props} src={portrait}/>;}
