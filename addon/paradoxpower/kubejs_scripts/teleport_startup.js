const FlightHandler = Java.loadClass('net.threetag.palladium.entity.FlightHandler');

const ForgeChunkManager = Java.loadClass('net.minecraftforge.common.world.ForgeChunkManager')

if (!global.px) { global.px = {} };

global.px.portalLifeTime = 40; //how long portals will stay open after the player has stopped powering them, in ticks

//register chunks to be force loaded by entity
global.px.setEntityChunkForced = function (entityOwner, forceChunkLoad) {
    let level = entityOwner.level
    let chunkPos = entityOwner.chunkPosition()

    // Parameters: (ServerLevel, modId, ownerUUID, chunkX, chunkZ, chunckLoad, ticking)
    let result = ForgeChunkManager['forceChunk(net.minecraft.server.level.ServerLevel,java.lang.String,java.util.UUID,int,int,boolean,boolean)'](
        level,
        'kubejs', //using kubejs as it is a registered mod and required by this mod
        entityOwner.uuid,
        chunkPos.x,
        chunkPos.z,
        forceChunkLoad,
        true // true = full entity ticking; false = redstone/block ticking only
    )
};

//check if target block is a good destination for a teleport. 
//this check asumes the calling entity is a standerd 2 block high by 1 block wide, so may have problems with oversized entites.
global.px.checkClear = function (level, checkPos) {
    return (level.getBlockState(checkPos).blocksMotion() && !level.getBlockState(checkPos.above(1)).blocksMotion() && !level.getBlockState(checkPos.above(2)).blocksMotion());
}

//get a safe spot near the target block if the target block is not a good destination for the teleport.
global.px.findSafeSpotNear = function (level, centerPos) {

    if (global.px.checkClear(level, centerPos)) return centerPos;

    const baseOffset = 2; // horizontal search radius
    let highOffset = 10; // vertical search distance above. allows a little more leeway for teleporting to the top of walls, cliffs etc, or through floors from below.

    // Determine the maximum height for search based on if the dimension has a ceiling or not, in the event that the target location is near the world height limit.
    // dimension.logicalHeight() is the closest thing that will give a height limit for dims with ceilings. it is used to limit some effects (including chorus fruits teleports)
    // custom dims can have ceilings and logicalHeight()s that dont match, but as this will only be for dims with cielings, im going to leave it in and hope the problem dims are few and far between.
    let maxHeight;
    let dimension = level.dimensionType();
    if (dimension.hasCeiling() === true) {
        maxHeight = dimension.logicalHeight() - 3;
    } else {
        maxHeight = 2031;
    }
    highOffset = Math.min(maxHeight - centerPos.y, highOffset);

    let bestPos = null;
    let closestDistSq = Infinity;

    // step through the rectangular search area for the closest safe spot to the center position. this will unfortunately bias the selection towards the -x, -y, -z corner of the search area.
    for (let x = -baseOffset; x <= baseOffset; x++) {
        for (let y = -baseOffset; y <= highOffset; y++) {
            for (let z = -baseOffset; z <= baseOffset; z++) {
                let checkPos = centerPos.offset(x, y, z);
                if (global.px.checkClear(level, checkPos)) {
                    let distSq = centerPos.distSqr(checkPos);
                    if (distSq < closestDistSq) {
                        closestDistSq = distSq;
                        bestPos = checkPos;
                    }
                }
            }
        }
    }
    return bestPos;
}

//create linked portals and mark them as belonging to the player
global.px.createPortalPair = function (entity, posA, posB) {

    function spawnPortal(origin, target, yaw, uuid) {
        // area_effect_cloud is invisible, has no AI, and doesn't interfere with blocks        
        let portal = entity.server.getLevel(origin.dim).createEntity('minecraft:area_effect_cloud')
        portal.setPosition(origin.x + 0.5, origin.y, origin.z + 0.5);
        portal.yaw = yaw;

        // Keep the cloud alive "permanently" and tag it for our tick loops
        portal.mergeNbt({
            Duration: 2000000000,
            Radius: 0.0,
            RadiusPerTick: 0.0,
            RadiusOnUse: 0.0,
            WaitTime: 0,
            Invulnerable: 1,
            Invisible: 1,
            Tags: ['paradoxpower_portal', 'paradoxpower_portal_' + uuid]
        });

        // Store destination coordinates in persistentData
        portal.persistentData.putDouble('paradoxpower_destX', target.x)
        portal.persistentData.putDouble('paradoxpower_destY', target.y)
        portal.persistentData.putDouble('paradoxpower_destZ', target.z)
        portal.persistentData.putString('paradoxpower_destDim', target.dim);

        //store portal duration. if portal isnt refreashed by player, they will timeout and be killed.
        portal.persistentData.putLong('paradoxpower_portal_duration', entity.level.time + global.px.portalLifeTime)

        portal.spawn();
        global.px.setEntityChunkForced(portal, true);
        return portal;
    }

    spawnPortal(posA, posB, entity.yaw, entity.uuid)
    spawnPortal(posB, posA, entity.yaw + 180, entity.uuid)
};


//get all portals belonging to uuid
global.px.getPortals = function (server, uuid) {
    let matches = [];

    // Iterate over every loaded dimensions (Overworld, Nether, End, modded dims)
    for (let level of server.allLevels) {
        for (let entity of level.getAllEntities()) {
            if (entity.tags.contains('paradoxpower_portal_' + uuid)) {
                matches.push(entity);
            }
        }
    }
    return matches;
}


global.px.killPortal = function (portal) {
    global.px.setEntityChunkForced(portal, false);
    portal.kill();
}

global.px.teleportTo = function (entity, sourceBlock, sourceDim, destBlock, destDim, particleYOffset) {

    const blockCenteringOffset = 0.5;
    const blockYOffset = 1;

    entity.teleportTo(destDim, destBlock.x + blockCenteringOffset, destBlock.y + blockYOffset, destBlock.z + blockCenteringOffset, [], entity.yaw, entity.pitch);

    if (entity.isPlayer()) {
        entity.server.scheduleInTicks(1, () => {
            entity.sendData('paradoxpower_sync_dimension_change', {});
        });
    }


    //spawn paricles are source and destination
    sourceDim.spawnParticles('minecraft:dust 0.6 0.3 0.9 0.5', true,
        sourceBlock.x + blockCenteringOffset,
        sourceBlock.y + blockYOffset + particleYOffset,
        sourceBlock.z + blockCenteringOffset,
        0.5, 0.5, 0.5, 100, 1
    );
    destDim.spawnParticles('minecraft:dust 0.6 0.3 0.9 0.5', true,
        destBlock.x + blockCenteringOffset,
        destBlock.y + blockYOffset + particleYOffset,
        destBlock.z + blockCenteringOffset,
        0.5, 0.5, 0.5, 100, 1
    );

    //delay sound so it play right for players that are the teleported entity
    entity.server.scheduleInTicks(5, () => {
        sourceDim.playSound(null, sourceBlock.x + blockCenteringOffset, sourceBlock.y + blockYOffset, sourceBlock.z + blockCenteringOffset, 'minecraft:entity.enderman.teleport', 'neutral', 1.0, 1.0);
        destDim.playSound(null, destBlock.x + blockCenteringOffset, destBlock.y + blockYOffset, destBlock.z + blockCenteringOffset, 'minecraft:entity.enderman.teleport', 'neutral', 1.0, 1.0);
    });

}

StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:teleport_ray')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Teleports the user to the block or entity they are looking at')

        .addProperty('range', 'float', 20, 'Max range of the teleport')
        .addProperty('swap', 'boolean', false, 'Swap with targetted entity')
        .addProperty('energy_bar_name', 'string', "", 'Energy Bar to deduct energy from on successful teleport')
        .addProperty('energy_bar_amount', 'integer', 0, 'Energy Amount to deduct on successful teleport')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled || entity.level.isClientSide()) return; // Ability is not enabled, return early.
            let range = entry.getPropertyByName('range');
            let swap = entry.getPropertyByName('swap');
            let energyBarName = entry.getPropertyByName('energy_bar_name');
            let energyAmount = entry.getPropertyByName('energy_bar_amount');
            let energyBar = holder.getEnergyBars().get(energyBarName)

            //reduce range to simulation distance if it exceeds it
            //hopfully will help with server/game load when teleporting around
            range = Math.min(range, (entity.level.getServer().getPlayerList().getSimulationDistance() * 16));

            //cast the ray and try to get a hit. will go through liquids, but not through non solid blocks like grass.
            const hit = entity.rayTrace(range, false);

            //get destination as block, even if target is an entity.
            let destBlock;
            if (!hit || hit.type == "MISS") {
                return;
            } else if (hit.type == "BLOCK") {
                swap = false; //cant swap the block.
                destBlock = hit.block.pos;
            } else if (hit.type == "ENTITY") {
                destBlock = hit.entity.blockPosition().below();
            }

            //check destination block is clear, if not find a safe spot near it, if possible. if not possible, do nothing.
            destBlock = global.px.findSafeSpotNear(entity.level, destBlock);
            if (!destBlock) return;

            //teleport the calling entity to the destination block and if swap is true, teleport the targeted entity to the source block.
            if (swap === true) {
                hit.entity.teleportTo(entity.x, entity.y, entity.z);
            }
            global.px.teleportTo(entity, entity.blockPosition().below(), entity.level, destBlock, entity.level, entity.getBbHeight() / 2)

            if (!energyBar || !energyAmount) return;
            energyBar.add(0 - energyAmount);
        });
});

StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:portal_destination_ray')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Saves the target block (or block under entity) that the player is looking at for use with portals')

        .addProperty('range', 'float', 20, 'Max range of the target')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled || entity.level.isClientSide()) return; // Ability is not enabled, return early.
            let range = entry.getPropertyByName('range');

            //cast the ray and try to get a hit. will go through liquids, but not through non solid blocks like grass.
            const hit = entity.rayTrace(range, false);

            //get destination as block, even if target is an entity.
            let destBlock;

            if (!hit || hit.type == "MISS") {
                return;
            } else if (hit.type == "BLOCK") {
                destBlock = hit.block.pos.relative(hit.facing);
            } else if (hit.type == "ENTITY") {
                destBlock = hit.entity.blockPosition()
            }

            let destY = destBlock.y;
            let destX = destBlock.x;
            let destZ = destBlock.z;
            let destDim = entity.level.dimension.toString();

            entity.persistentData.putDouble('paradoxpower_destX', destX);
            entity.persistentData.putDouble('paradoxpower_destY', destY);
            entity.persistentData.putDouble('paradoxpower_destZ', destZ);
            entity.persistentData.putString('paradoxpower_destDim', destDim);
            entity.tell('New portal destination set: ' + destX + " " + destY + " " + destZ + " " + destDim)

        });
});

StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:damage_aoe')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Cause damage to hostile entities around the player')

        .addProperty('radius', 'float', 3, 'Radius of the AoE')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
        })

        .tick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
        })

        .lastTick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
        });
});

StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:damage_ranged_aoe')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Cause damage to hostile entities around the target location')

        .addProperty('radius', 'float', 3, 'Radius of the AoE')
        .addProperty('range', 'float', 20, 'Max range of the AoE')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
            let range = entry.getPropertyByName('range');
        })

        .tick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
            let range = entry.getPropertyByName('range');
        })

        .lastTick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
            let range = entry.getPropertyByName('range');
        });
});

StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:damage_ultimate')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Cause damage to hostile entities around the player and teleport them around')

        .addProperty('radius', 'float', 50, 'Radius of the AoE')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
        })

        .tick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
        })

        .lastTick((entity, entry, holder, enabled) => {
            if (!enabled) return;
            let radius = entry.getPropertyByName('radius');
        });
});

//todo: clean up addProperty's maybe creating new ones or just removing all of them. using minecraft built in particles limits the options that would work, so just hard coded atm
StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:open_portal')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Open a Portal to a target location, allowing for teleportation between the two locations.')

        .addProperty('particle_red', 'float', 0.3, 'Red component of particle color')
        .addProperty('particle_green', 'float', 0.3, 'Green component of particle color')
        .addProperty('particle_blue', 'float', 0.3, 'Blue component of particle color')
        .addProperty('particle_scale', 'float', 0.5, 'Particle scale')
        .addProperty('particle_count', 'integer', 50, 'Particle amount')
        .addProperty('sound', 'string', 'minecraft:entity.enderman.teleport', 'Sound effect')
        .addProperty('sound_volume', 'float', 1.0, 'Sound volume')
        .addProperty('sound_pitch', 'float', 1.0, 'Sound pitch')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled) return; // Ability is not enabled, return early.

            let portals = global.px.getPortals(entity.server, entity.uuid);

            portals.forEach(portal => {
                global.px.killPortal(portal);
            });

            let destX = entity.persistentData.getDouble('paradoxpower_destX') || 0;
            let destY = entity.persistentData.getDouble('paradoxpower_destY') || 64;
            let destZ = entity.persistentData.getDouble('paradoxpower_destZ') || 0;
            let destDim = entity.persistentData.getString('paradoxpower_destDim') || 'minecraft:overworld';

            const eyePos = entity.getEyePosition()
            const lookVec = entity.getLookAngle()
            const targetVec = eyePos.add(lookVec.scale(4.0))
            const blockPos = BlockPos.containing(targetVec)

            let posA = { x: blockPos.x, y: blockPos.y - 1, z: blockPos.z, dim: entity.level.dimension.toString() }
            let posB = { x: destX, y: destY, z: destZ, dim: destDim }

            global.px.createPortalPair(entity, posA, posB)
        })

        .tick((entity, entry, holder, enabled) => {
            if (!enabled) return; // Ability is not enabled, return early.

            //todo: deducte energy from player for keeping the portals open

            let portals = global.px.getPortals(entity.server, entity.uuid)

            portals.forEach(portal => {
                portal.persistentData.putLong('paradoxpower_portal_duration', entity.level.time + global.px.portalLifeTime)
            });
        })
});

StartupEvents.registry('block', event => {
    event.create('paradoxpower:inbetween_pinch')
        .displayName('Fabric of The Inbetween')
        .textureAll('minecraft:block/white_stained_glass')
        .stoneSoundType()
        .hardness(0.3)
        .resistance(10)
        .defaultTranslucent()
        .noValidSpawns(true)
        .suffocating(false)
        .noDrops()
})

StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:teleport_inbetween')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Teleport to/from The Inbetween."')

        .addProperty('value', 'float', 0.0, 'paramater')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled || entity.level.isClientSide()) return; // Ability is not enabled, return early.

            let level = entity.level;
            let sourceDim = level.dimension;
            let server = entity.server;


            if (sourceDim.toString() !== 'paradoxpower:the_inbetween') {

                let destDim = server.getLevel('paradoxpower:the_inbetween');

                //update last visited dim to persistentData
                entity.persistentData.putString('paradoxpower_lastvisiteddim', sourceDim.toString())

                //teleport and put the player in creative flight to stop them moving/falling before they are loaded at their end
                global.px.teleportTo(entity, entity.blockPosition().below(), entity.level, entity.blockPosition().below(), destDim, entity.getBbHeight() / 2)
                entity.setMotion(0, 0, 0);
                entity.hurtMarked = true
                entity.abilities.flying = true;
                entity.onUpdateAbilities()

                //schedule flight type change and client sync for the next tick, to make sure teleport and creative flight are active
                server.scheduleInTicks(1, () => {
                    entity.sendData('paradoxpower_enable_Flight', {});
                });

            } else {

                let destDim = server.getLevel(entity.persistentData.getString("paradoxpower_lastvisiteddim"));

                global.px.teleportTo(entity, entity.blockPosition().below(), entity.level, entity.blockPosition().below(), destDim, entity.getBbHeight() / 2)

            }
        })
});

StartupEvents.registry('palladium:abilities', (event) => {
    event.create('paradoxpower:pinch_fabric')
        .icon(palladium.createItemIcon('minecraft:ender_pearl'))
        .documentationDescription('Pinch the fabric of The Inbetween.')

        .addProperty('value', 'float', 0.0, 'paramater')

        .firstTick((entity, entry, holder, enabled) => {
            if (!enabled) return; // Ability is not enabled, return early.

            let level = entity.level;
            if (!level) return;
            let targetStartPos = entity.blockPosition().below();
            if (!targetStartPos) return;
            let targetNewBlock = new Block.getBlock('paradoxpower:inbetween_pinch').defaultBlockState();
            if (!targetNewBlock) return;
            for (let x = targetStartPos.x - 1; x <= targetStartPos.x + 1; x++) {
                for (let z = targetStartPos.z - 1; z <= targetStartPos.z + 1; z++) {
                    let targetPos = new BlockPos(x, targetStartPos.y, z);
                    if (!targetPos) continue;
                    let targetBlockState = level.getBlockState(targetPos);
                    if (!targetBlockState) continue;
                    if (targetBlockState.isAir()) {
                        level.setBlock(targetPos, targetNewBlock, 3);
                    }
                }
            }
        })
});