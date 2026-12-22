import {Injectable, NotFoundException} from "@nestjs/common";
import {UserRepository} from "./user.repository";
import {UserDto} from "./entities";
import {UpdateUserDto} from "./entities/update-user.dto";

@Injectable()
export class UserService{
    constructor(private userRepository: UserRepository) {
    }

    async getUser(userId: number, accountId: number): Promise<UserDto>{
        const user = await this.userRepository.getUser(userId, accountId);
        if(user){
            return {
                id: Number(user.id),
                username: user.username,
                accountId: Number(user.accountId),
                firstName: user.firstName,
                lastName: user.lastName,
                isVerified: user.isVerified,
                isBlocked: user.isBlocked,
                isDeleted: user.isDeleted,
                createdAt: user.createdAt,
                updatedAt: user.updatedAt,
            }
        }
        throw new NotFoundException(`User with id ${userId} not found`);
    }

    async updateUser(userId: number, accountId: number, updateUserDto:UpdateUserDto): Promise<UserDto> {
        // Prisma update throws on a missing row, so look it up first to answer 404
        await this.getUser(userId, accountId);
        const user = await this.userRepository.updateUser(userId, accountId, {
            firstName: updateUserDto.firstName,
            lastName: updateUserDto.lastName,
        });
        if(user){
            return {
                id: Number(user.id),
                username: user.username,
                accountId: Number(user.accountId),
                firstName: user.firstName,
                lastName: user.lastName,
                isVerified: user.isVerified,
                isBlocked: user.isBlocked,
                isDeleted: user.isDeleted,
                createdAt: user.createdAt,
                updatedAt: user.updatedAt,
            }
        }
        throw new NotFoundException(`User with id ${userId} not found`);

    }
}