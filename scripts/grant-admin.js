import { db } from '../src/prisma/db.js';
import { audit } from '../src/lib/admin.js';

const args = process.argv.slice(2),
    index = args.indexOf('--email');

const email = index >= 0
    ? args[index + 1]?.trim().toLowerCase()
    : '';

try {
    if (!email || !email.includes('@')) {
        throw new Error(
            'Usage: npm run admin:grant -- --email your-account@example.com [--apply]'
        );
    }

    const user = await db.orm.public.User
        .where({ email })
        .select(
            'id',
            'name',
            'email',
            'isActive'
        )
        .include('roles')
        .first();

    if (!user) {
        throw new Error(
            'Register this account on the website first.'
        );
    }

    if (!user.isActive) {
        throw new Error(
            'This account is suspended. Restore it before assigning access.'
        );
    }

    if (user.roles.some((r) => r.role === 'ADMIN')) {
        console.log(
            'This account already has administrator access.'
        );
    } else if (!args.includes('--apply')) {
        console.log(
            JSON.stringify(
                {
                    preview: true,
                    account: {
                        id: user.id,
                        name: user.name,
                        email: user.email
                    },
                    action: 'Grant administrator access',
                    apply: 'Repeat this command with --apply to grant access.'
                },
                null,
                2
            )
        );
    } else {
        await db.transaction(async (tx) => {
            await tx.orm.public.UserRole.create({
                userId: user.id,
                role: 'ADMIN'
            });

            await audit(
                tx,
                user.id,
                'ADMIN_BOOTSTRAP_GRANT',
                'User',
                user.id,
                {
                    source: 'Local server setup command'
                }
            );
        });

        console.log(
            'Administrator access granted. Refresh the website and open /admin.'
        );
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await db.close();
}