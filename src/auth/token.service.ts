import {Injectable} from "@nestjs/common";

import * as jwt from 'jsonwebtoken';
import {AuthenticationConf} from "./authentication.conf";
import {TOKEN_ALGORITHM, TOKEN_ISSUER, TokenPurpose} from "./token-purpose";

export interface JwtHeader {
    alg: string | Algorithm;
    typ?: string | undefined;
    cty?: string | undefined;
    crit?: Array<string | Exclude<keyof JwtHeader, "crit">> | undefined;
    kid?: string | undefined;
    jku?: string | undefined;
    x5u?: string | string[] | undefined;
    "x5t#S256"?: string | undefined;
    x5t?: string | undefined;
    x5c?: string | string[] | undefined;
}

export interface JwtPayload {
    [key: string]: any;
    iss?: string | undefined;
    sub?: string | undefined;
    aud?: string | string[] | undefined;
    exp?: number | undefined;
    nbf?: number | undefined;
    iat?: number | undefined;
    jti?: string | undefined;
}

export interface Jwt {
    header: JwtHeader;
    payload: JwtPayload | string;
    signature: string;
}


@Injectable()
export class TokenService {
    private options:{
            secretKey: string
            expiresIn: string
        }
    constructor(authenticationConf: AuthenticationConf) {
        this.options = {
            secretKey: authenticationConf.jwt_secret,
            expiresIn: authenticationConf.jwt_expire_in
        }
    }

    verify(token: string, purpose: TokenPurpose):Promise<Jwt> {
        return new Promise((resolve, reject) => jwt.verify(token, this.options.secretKey, {
            complete: true,
            ...this.expectedClaims(purpose),
        }, (error, decoded) => {
            {
                if (error) {
                    reject(error)
                }
                resolve(decoded as Jwt)
            }
        }))
    }

    /** Verifies everything except the validity period. */
    decode(token: string, purpose: TokenPurpose):Promise<Jwt> {
        return new Promise((resolve, reject) => {
            jwt.verify(token,this.options.secretKey,{
                complete: true,
                ignoreExpiration: true,
                ignoreNotBefore: true,
                ...this.expectedClaims(purpose),
            },(error, decoded) => {
                if(error){
                    reject(error)
                }
                resolve(decoded as Jwt)
            })
        })
    }

    private expectedClaims(purpose: TokenPurpose) {
        return {
            algorithms: [TOKEN_ALGORITHM] as jwt.Algorithm[],
            issuer: TOKEN_ISSUER,
            audience: purpose,
        }
    }

    sign(
        payload: object,
        purpose: TokenPurpose,
        options?: {
            expiresIn?: string | number | undefined
        }
    ): Promise<string>{
        return new Promise<string>((resolve, reject) => {
            jwt.sign(payload, this.options.secretKey,{
                expiresIn: this.options.expiresIn,
                ...(options || {}),
                algorithm: TOKEN_ALGORITHM,
                issuer: TOKEN_ISSUER,
                audience: purpose,
            } as jwt.SignOptions,
            (error, encoded) => {
                if(error){
                    reject(error)
                }
                resolve(encoded)
            })
        })
    }
}
