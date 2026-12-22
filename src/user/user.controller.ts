import {Body, Controller, Delete, Get, Logger, NotImplementedException, Put, UseGuards} from "@nestjs/common";
import {UserDto} from "./entities";
import {IntParam} from "../decorators";
import {UserService} from "./user.service";
import {UpdateUserDto} from "./entities/update-user.dto";
import {JwtGuard} from "../auth/guards";
import {JwtPayload, RequirePermissions} from "../auth/decorators";
import {JwtPayloadDto, PrivilegeEnum} from "../auth/entities";

@UseGuards(JwtGuard)
@Controller('user')
export class UserController {
    private readonly logger = new Logger(UserController.name);
    constructor(private userService: UserService) {
    }

    @Get(':id')
    async getUser(
        @JwtPayload() jwtPayload: JwtPayloadDto,
        @IntParam('id') userId:number):Promise<UserDto>{
        try {
            this.logger.log(`User ${jwtPayload.id} is getting user ${userId}`);
            const response = await this.userService.getUser(userId, jwtPayload.account);
            this.logger.log(`User ${userId} fetched by user ${jwtPayload.id}`);
            return response;
        } catch (error) {
            this.logger.error(`Failed to get user ${userId} for user ${jwtPayload.id} with error: ${error.message}`);
            throw error;
        }
    }

    @Put(':user-id')
    @RequirePermissions({resource: 'user', privilege: PrivilegeEnum.UPDATE})
    async updateUser(
        @JwtPayload() jwtPayload: JwtPayloadDto,
        @IntParam('user-id') userId:number,
        @Body() updateUserDto:UpdateUserDto):Promise<UserDto> {
        try {
            this.logger.log(`User ${jwtPayload.id} is updating user ${userId}`);
            const response = await this.userService.updateUser(userId, jwtPayload.account, updateUserDto);
            this.logger.log(`User ${userId} updated by user ${jwtPayload.id}`);
            return response;
        } catch (error) {
            this.logger.error(`Failed to update user ${userId} for user ${jwtPayload.id} with error: ${error.message}`);
            throw error;
        }
    }

    @Delete(':user-id')
    @RequirePermissions({resource: 'user', privilege: PrivilegeEnum.DELETE})
    async deleteUser(
        @JwtPayload() _jwtPayload: JwtPayloadDto,
        @IntParam('user-id') _userId:number):Promise<void>{
        throw new NotImplementedException("Delete user is not implemented");
    }
}