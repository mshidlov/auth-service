import {
    Body,
    Controller,
    Get, HttpStatus,
    Logger,
    Param,
    ParseIntPipe,
    Post, Req,
    Res,
    UnauthorizedException,
    UseGuards
} from "@nestjs/common";
import {LoginRequest, LoginResponse, SsoPayloadDto, SignupRequest} from "./entities";
import {AuthenticationService} from "./authentication.service";
import {Response, Request} from "express";
import {ProfilePayload} from "./decorators";
import {AuthGuard} from "@nestjs/passport";
import {AuthenticationConf} from "./authentication.conf";
import {GoogleRedirectGuard} from "./guards";

@Controller()
export class AuthenticationController{
    private readonly logger = new Logger(AuthenticationController.name);

    constructor(
        private authenticationConf: AuthenticationConf,
        private authenticationService: AuthenticationService) {
    }

    @Post('login')
    async login(@Body() loginRequest:LoginRequest,
                @Res({ passthrough: true }) response:Response): Promise<LoginResponse>{
        try {
            // The username is not logged: people type passwords into that field by mistake.
            this.logger.log('Login attempt');
            const result = await this.authenticationService.login(loginRequest);
            this.setCookies(response, result.access_token, result.refresh_token);
            this.logger.log(`Login successful for user ${result.user.id}`);
            return result;
        } catch (error) {
            this.logger.error(`Login failed with error ${error}`);
            throw error;
        }
    }


    //TODO: Unique constraint failed on the constraint: `user_username_key`
    @Post('signup')
    async signup(@Body() signupRequest:SignupRequest,
                 @Res({passthrough: true}) response: Response): Promise<LoginResponse>{
        try {
            this.logger.log('Signup attempt');
            const result = await this.authenticationService.signup(signupRequest.password, signupRequest.username, signupRequest.email);
            this.setCookies(response, result.access_token, result.refresh_token);
            this.logger.log(`Signup successful for user ${result.user.id}`);
            return result;
        } catch (error) {
            this.logger.error('Signup failed');
            throw error;
        }
    }


    @Get('logout/:userId')
    async logout(@Param('userId', ParseIntPipe) userId: number,
                 @Req() req: Request,
                  @Res({ passthrough: true }) response:Response):Promise<void>{
        const cookies = this.tokenCookies(req);
        if(!cookies){
            return
        }
        await this.authenticationService.logout(cookies.access_token, cookies.refresh_token,userId);
        this.clearCookies(response);
        return;
    }

    @Get('refresh')
    async refresh(
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response,
    ): Promise<Omit<LoginResponse, 'user'>> {
        const cookies = this.tokenCookies(req);
        if(!cookies && !(req.headers['x-refresh-token'] && req.headers.authorization)){
            throw new UnauthorizedException("Action is not allowed")
        }
        const { access_token, refresh_token } = await this.authenticationService.refresh({
            cookies,
            headers: req.headers.authorization && req.headers['x-refresh-token'] ? {
                access_token: req.headers.authorization,
                refresh_token: req.headers['x-refresh-token'] as string,
            } : undefined,
        });
        this.setCookies(res, access_token, refresh_token);
        return {
            access_token,
            refresh_token,
        };
    }

    /** The token cookies, if both are usable. cookie-parser can also produce values that are not strings. */
    private tokenCookies(req: Request): { access_token: string; refresh_token: string } | undefined {
        const { access_token, refresh_token } = req.cookies;
        if (typeof access_token !== 'string' || typeof refresh_token !== 'string' || !access_token || !refresh_token) {
            return undefined;
        }
        return { access_token, refresh_token };
    }

    private setCookies(
        res: Response,
        access_token: string,
        refresh_token: string,
    ) {
        res.cookie('access_token', access_token, { httpOnly: true, secure: true });
        res.cookie('refresh_token', refresh_token, {
            httpOnly: true,
            secure: true,
        });
    }

    private clearCookies(
        res: Response,
    ) {
        res.clearCookie('access_token');
        res.clearCookie('refresh_token');
    }

    @Get('google/login')
    @UseGuards(AuthGuard('google'))
    async googleLogin() {
        // Initiates Google OAuth flow
    }


    @Get('google/signup')
    @UseGuards(AuthGuard('google'))
    async googleSignup() {
        // Initiates Google OAuth flow
    }

    @Get('google/redirect')
    @UseGuards(GoogleRedirectGuard)
    async googleAuthRedirect(@ProfilePayload() profile: SsoPayloadDto, @Res() res): Promise<void> {
        if (!profile?.id) {
            this.logger.error('Error in Google authentication: profile is empty');
            res.redirect(HttpStatus.FOUND, `${this.authenticationConf.sso_error_page_url}?message=Error in Google authentication`);
            return;
        }

        try {
            const result = await this.authenticationService.sso('GOOGLE',profile)
            this.setCookies(res, result.access_token, result.refresh_token);
            res.redirect(HttpStatus.FOUND, this.authenticationConf.sso_login_success_redirect_url);
        } catch (error) {
            this.logger.error(`Error in Google authentication, google id ${profile.id}, email ${profile.email}`, error);
            res.redirect(HttpStatus.FOUND, `${this.authenticationConf.sso_error_page_url}?message=Error in Google authentication`);
        }
    }

}